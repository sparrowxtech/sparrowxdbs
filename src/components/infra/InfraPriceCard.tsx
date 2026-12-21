import React, { useState } from "react";
import { ArrowRight, Check, MessageCircle } from "lucide-react";
import {
  computePlanPrice,
  INFRA_REGIONS,
  type BillingCycle,
  type InfraRegionId,
  type InfraServerPlan,
} from "@/lib/infra-plans";
import { buildWhatsAppSupportUrl, DISCORD_SUPPORT_URL } from "@/lib/whatsapp-support";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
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
      className={`group relative flex h-full flex-col rounded-xl border bg-[#070B14] p-5 sm:p-6 transition-colors duration-150 ${
        isXeon
          ? "border-sky-500/25 hover:border-sky-400/45"
          : "border-red-500/25 hover:border-red-400/45"
      }`}
    >
      {/* Top Row: Series Tag + Inline Stock Status */}
      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
        <span
          className={`inline-flex shrink-0 items-center rounded-md border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider whitespace-nowrap ${
            isXeon
              ? "border-sky-400/35 bg-sky-500/10 text-sky-300"
              : "border-red-500/35 bg-red-500/10 text-red-400"
          }`}
        >
          {isXeon ? "XEON GOLD" : "RYZEN 9 9950X"}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
          <span>In Stock</span>
        </span>
      </div>

      {/* Centered 3D Processor Visual Stage */}
      <div className="my-6 flex items-center justify-center">
        <Css3DMetallicProcessor
          variant={isXeon ? "xeon" : "ryzen"}
          tiltX={tilt.x}
          tiltY={tilt.y}
        />
      </div>

      {/* Left-Aligned Plan Title & Subtitle */}
      <div className="min-w-0">
        <h3 className="text-xl font-bold tracking-tight text-white truncate">
          {plan.name}
        </h3>
        <p className="mt-0.5 text-xs text-zinc-400 truncate">
          {plan.cpuAllocation} · {plan.dedicatedIpv4Included ? "1 Dedicated IPv4" : "IPv6 + NAT IPv4"}
        </p>
      </div>

      {/* Left-Aligned Dual-Currency Price Block */}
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
        <p className="mt-1 font-mono text-xs text-zinc-400 truncate">
          {secondaryPrice.formattedMonthly}/mo · {inrPrice.unitMonthly.toLocaleString("en-IN")} Coins
        </p>
      </div>

      {/* Network & DDoS Strip */}
      <div
        className={`mt-4 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 whitespace-nowrap ${
          isXeon
            ? "border-sky-500/30 bg-[#0B1426]"
            : "border-red-500/30 bg-[#190C12]"
        }`}
      >
        <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-white">
          <span
            className={`size-2 rounded-full ${isXeon ? "bg-sky-400" : "bg-red-400"}`}
            aria-hidden="true"
          />
          <span>{networkLabel}</span>
        </span>
        <span
          className={`rounded border px-2 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap ${
            isXeon
              ? "border-sky-400/30 bg-sky-500/10 text-sky-200"
              : "border-red-400/30 bg-red-500/10 text-red-200"
          }`}
        >
          L3/L4 DDoS Shield
        </span>
      </div>

      {/* Inline BEST FOR Inset Box */}
      <div className="mt-3 min-h-[56px] rounded-lg border border-white/[0.06] bg-[#0B101C] px-3 py-2.5 text-xs leading-relaxed">
        <span
          className={`mr-1.5 font-mono font-semibold uppercase tracking-wider ${
            isXeon ? "text-sky-400" : "text-red-400"
          }`}
        >
          BEST FOR:
        </span>
        <span className="text-zinc-300">{plan.bestFor}</span>
      </div>

      {/* Clean 2x2 Spec Matrix (No Decorative Icons) */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-white/[0.07] bg-[#0A0F1A] px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            {plan.isVds ? "DEDICATED" : "VCPU"}
          </span>
          <span className="mt-1 block font-mono text-sm font-semibold text-white tabular-nums">
            {plan.coresThreads}
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.07] bg-[#0A0F1A] px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            MEMORY
          </span>
          <span className="mt-1 block font-mono text-sm font-semibold text-white tabular-nums">
            {plan.ram.replace(" (Unshared)", "")}
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.07] bg-[#0A0F1A] px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            STORAGE
          </span>
          <span className="mt-1 block font-mono text-sm font-semibold text-white tabular-nums">
            {plan.storage}
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.07] bg-[#0A0F1A] px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            TRANSFER
          </span>
          <span className="mt-1 block font-mono text-sm font-semibold text-white tabular-nums">
            {plan.transferTb} TB/mo
          </span>
        </div>
      </div>

      {/* Compact Resource Checklist */}
      <ul className="mt-4 mb-5 space-y-1.5 text-[11px] text-zinc-300">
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
          className={`inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 whitespace-nowrap ${
            isXeon
              ? "bg-[#0071C5] hover:bg-[#0284C7]"
              : "bg-[#DC2626] hover:bg-[#EF4444]"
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
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-[#5865F2]/50 hover:bg-[#5865F2]/15 hover:text-white whitespace-nowrap"
          >
            <DiscordLogo className="size-3.5 shrink-0 text-[#8B95FF]" />
            <span>Discord</span>
          </a>
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300 whitespace-nowrap"
          >
            <MessageCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>WhatsApp</span>
          </a>
        </div>
      </div>
    </article>
  );
}
