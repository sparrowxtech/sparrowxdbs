import React, { useEffect, useId, useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Cpu,
  Globe,
  HardDrive,
  LayoutGrid,
  List,
  Menu,
  MessageCircle,
  Network,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { Floating3DVisual } from "@/components/ui/Floating3DVisual";
import { Real3DProcessorChip } from "@/components/ui/Real3DProcessorChip";
import {
  IntelXeonChipPinIcon,
  RyzenChipPinIcon,
  HardwarePinGridWatermark,
} from "@/components/ui/ProcessorChipPinIcons";
import { IntelXeonGoldPricingSection } from "@/components/infra/IntelXeonGoldPricingSection";
import { SparrowxLivePingProbe } from "@/components/SparrowxLivePingProbe";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { SparrowxFooter } from "@/components/SparrowxFooter";
import { SparrowxPoweredByTech } from "@/components/SparrowxPoweredByTech";
import {
  computePlanPrice,
  DEDICATED_IPV4_ADDON_INR,
  DEDICATED_IPV4_ADDON_USD,
  INFRA_PLANS,
  INFRA_REGIONS,
  type BillingCycle,
  type InfraProcessorTier,
  type InfraRegionId,
  type InfraServerPlan,
} from "@/lib/infra-plans";
import { buildWhatsAppSupportUrl } from "@/lib/whatsapp-support";
import { buildMasterHref } from "@/lib/routing";

type IsolationView = "vps" | "vds" | "all";
type ProcessorFilter = "all" | InfraProcessorTier;

const BILLING_OPTIONS: Array<{ id: BillingCycle; label: string; badge?: string }> = [
  { id: "monthly", label: "Monthly" },
  { id: "quarterly", label: "Quarterly", badge: "-15%" },
  { id: "annual", label: "Annual", badge: "-20%" },
];

const ISOLATION_CARDS: Array<{
  id: "vps" | "vds";
  title: string;
  subtitle: string;
  summary: string;
  startingUsd: number;
  startingInr: number;
  image: string;
  accent: "cyan" | "orange";
  specs: string[];
}> = [
  {
    id: "vps",
    title: "Cloud VPS",
    subtitle: "Fair-Share vCPU · Burst-Friendly Compute",
    summary:
      "Honest fair-share KVM virtual servers built for websites, bots, Docker stacks, staging, and small game servers — with soft-cap bandwidth and zero surprise overage bills.",
    startingUsd: 8,
    startingInr: 699,
    image: "/3d/vps-kvm-cubes.svg",
    accent: "cyan",
    specs: [
      "Fair-share burst-friendly vCPUs (Xeon Gold or Ryzen 9 9950X)",
      "Up to 1 Gbps shared port · 1–5 TB quota (10 Mbps soft cap)",
      `Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +₹${DEDICATED_IPV4_ADDON_INR} / $${DEDICATED_IPV4_ADDON_USD.toFixed(2)}/mo)`,
      "7-day first-order refund + free initial data migration",
    ],
  },
  {
    id: "vds",
    title: "Dedicated VDS",
    subtitle: "1:1 Pinned Physical Cores · Zero CPU Steal",
    summary:
      "Dedicated physical CPU cores and unshared memory engineered for sustained 100% load — production databases, high-tick multiplayer servers, and low-latency APIs.",
    startingUsd: 24,
    startingInr: 1999,
    image: "/3d/game-server-node.svg",
    accent: "orange",
    specs: [
      "1:1 pinned physical cores (zero CPU steal, unshared RAM)",
      "Priority 1 Gbps port · 3–12 TB quota (10 Mbps soft cap)",
      "1 Dedicated IPv4 + /64 IPv6 included at no extra cost",
      "Unified Singapore & Sydney pricing (0% Sydney surcharge)",
    ],
  },
];

const TRANSPARENCY_FAQS = [
  {
    q: "What is the exact difference between Cloud VPS and Dedicated VDS?",
    a: "Cloud VPS plans use fair-share vCPUs that burst cleanly for typical web, bot, API, and light game workloads. Dedicated VDS plans allocate 1:1 pinned physical CPU cores with zero CPU steal, unshared RAM, a priority 1 Gbps port, and 1 Dedicated IPv4 included — built for continuous 100% load.",
  },
  {
    q: "What happens if I use 100% of my monthly bandwidth transfer quota?",
    a: "You will never receive a surprise overage invoice. Every plan lists its exact monthly transfer quota upfront (1 TB to 12 TB). If your server exceeds its monthly quota, its port speed softly throttles to 10 Mbps until the next billing cycle resets.",
  },
  {
    q: "How do Intel Xeon Gold and AMD Ryzen 9 9950X compare for game servers and apps?",
    a: "Choose Intel Xeon Gold for budget-friendly game server hosting (SA-MP, Vanilla/SMP Minecraft, Terraria, Valheim, Palworld, FiveM dev servers, and multi-server communities) as well as databases, Docker stacks, web apps, and 24/7 SaaS — giving you 25–30% more ECC RAM per dollar. Upgrade to AMD Ryzen 9 9950X (up to 5.7 GHz Extreme Clock) for single-thread intensive competitive workloads like heavy Rust wipes, large modded Minecraft packs, high-player FiveM cities, trading bots, real-time APIs, and CI/CD runners.",
  },
  {
    q: "How do IPv4, IPv6, and the Dedicated IPv4 add-on work?",
    a: "All Dedicated VDS plans include 1 Dedicated IPv4 plus a /64 IPv6 subnet. Cloud VPS plans include Dedicated IPv6 plus NAT IPv4 port forwarding by default to keep entry prices transparent — and you can attach a Dedicated IPv4 anytime in the configurator for ₹299 / $3.50 per month.",
  },
  {
    q: "Why do Singapore and Sydney, Australia cost the exact same price?",
    a: "Most APAC hosting providers add a 15–25% regional surcharge for Sydney. SparrowX maintains unified APAC parity pricing across both our Singapore (SEA & India Low-Latency Hub) and Sydney, Australia (Oceania / ANZ Hub) infrastructure nodes — zero surcharge in either currency.",
  },
  {
    q: "How do the 7-day refund guarantee and free migration work?",
    a: "First-time VPS orders are backed by a 7-day no-questions refund window (excluding abuse or DDoS policy violations). We also assist with free initial data migration from your previous provider so you can switch without downtime risk.",
  },
] as const;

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
  const isXeon = plan.processorTier === "xeon-gold";
  const isHighlighted = Boolean(plan.featured || plan.badge);
  const regionMeta =
    INFRA_REGIONS.find((r) => r.id === selectedRegion) ?? INFRA_REGIONS[0]!;

  const whatsappHref = buildWhatsAppSupportUrl(
    `Hi SparrowX, I want to deploy ${plan.name} (${plan.cpuModel} · ${plan.coresThreads} · ${plan.ram} · ${plan.storage} · ${plan.transferLabel} · ${regionMeta.name} · ${usdPrice.formattedMonthly} / ${inrPrice.formattedMonthly}/mo · ${billingCycle}).`,
  );

  return (
    <article
      className={`group relative flex flex-col justify-between rounded-2xl border p-5 sm:p-6 transition-all duration-200 ${
        isXeon
          ? isHighlighted
            ? "border-sky-400/60 bg-gradient-to-b from-[#0A111D]/95 via-[#060A12]/95 to-[#030509] shadow-[0_14px_45px_-12px_rgba(2,132,199,0.38)]"
            : "border-white/[0.09] bg-gradient-to-b from-[#0A111D]/95 via-[#060A12]/95 to-[#030509] hover:border-sky-400/45"
          : isHighlighted
            ? "border-red-500/60 bg-gradient-to-b from-[#160A0E]/95 via-[#0A070B]/95 to-[#030408] shadow-[0_14px_45px_-12px_rgba(237,28,36,0.38)]"
            : "border-white/[0.09] bg-gradient-to-b from-[#130A0D]/95 via-[#09070B]/95 to-[#030408] hover:border-red-500/50 hover:shadow-[0_14px_45px_-12px_rgba(237,28,36,0.3)]"
      }`}
    >
      <HardwarePinGridWatermark accent={isXeon ? "blue" : "red"} />

      <div className="relative z-10 flex flex-col">
        {/* Status & Architecture Strip */}
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-md border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                isXeon
                  ? "border-sky-400/30 bg-sky-400/10 text-sky-300"
                  : "border-red-500/30 bg-red-500/10 text-red-400"
              }`}
            >
              {isXeon ? "Xeon Gold" : "Ryzen 9"}
            </span>
            {!isXeon && (
              <span className="font-mono text-[10px] uppercase tracking-wider text-amber-300/80">
                5.7 GHz
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {plan.badge && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white ${
                  isXeon ? "bg-[#0071C5]" : "bg-[#ED1C24]"
                }`}
              >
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

        {/* Real Processor Hardware Photo & Plan Identity */}
        <div className="flex items-center gap-3.5">
          {isXeon ? (
            <IntelXeonChipPinIcon className="size-14" />
          ) : (
            <RyzenChipPinIcon className="size-14" />
          )}
          <div className="min-w-0">
            <h3
              className={`text-xl font-extrabold text-white tracking-tight transition-colors ${
                isXeon ? "group-hover:text-sky-300" : "group-hover:text-red-400"
              }`}
            >
              {plan.name}
            </h3>
            <p
              className={`font-mono text-[11px] mt-0.5 truncate ${
                isXeon ? "text-sky-300/85" : "text-red-300/85"
              }`}
            >
              {plan.cpuAllocation}
            </p>
            <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
              {plan.dedicatedIpv4Included ? "1 Dedicated IPv4 Incl." : "IPv6 + NAT IPv4"}
            </span>
          </div>
        </div>

        {/* Dual Currency Pricing Band */}
        <div className="mt-5 pb-4 border-b border-white/[0.08] tabular-nums">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-extrabold text-white tracking-tight">
                {primaryPrice.formattedMonthly}
              </span>
              <span className="text-xs text-zinc-400 font-medium">/mo</span>
            </div>
            <span
              className={`font-mono text-xs font-semibold ${
                isXeon ? "text-sky-300/90" : "text-red-300/90"
              }`}
            >
              {secondaryPrice.formattedMonthly}/mo
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono">
            <span className="text-zinc-500">
              {billingCycle === "monthly"
                ? "SG & SYD same price"
                : `Billed ${primaryPrice.formattedTotal} / ${primaryPrice.cycleMonths}mo`}
            </span>
            {primaryPrice.discountPct > 0 && (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                Save {primaryPrice.discountPct}%
              </span>
            )}
          </div>
        </div>

        {/* Best For Workload Tag */}
        <div
          className={`mt-3.5 rounded-xl border px-3 py-2 ${
            isXeon
              ? "border-sky-400/15 bg-sky-500/[0.06]"
              : "border-red-500/20 bg-red-500/[0.06]"
          }`}
        >
          <span
            className={`block font-mono text-[9px] uppercase tracking-widest ${
              isXeon ? "text-sky-300/80" : "text-red-300/80"
            }`}
          >
            Best For
          </span>
          <p className="mt-0.5 text-xs font-medium text-zinc-200 leading-snug">
            {plan.bestFor}
          </p>
        </div>

        {/* Precision 2x2 Hardware Spec Matrix */}
        <div className="mt-3.5 grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-xl border border-white/[0.06] bg-[#04050A]/90 px-3 py-2.5">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              <Cpu
                className={`size-3 ${isXeon ? "text-sky-400" : "text-red-400"}`}
                aria-hidden="true"
              />
              <span>{plan.isVds ? "Dedicated" : "vCPU"}</span>
            </span>
            <span className="mt-1 block font-mono text-xs font-semibold text-white">
              {plan.coresThreads}
            </span>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#04050A]/90 px-3 py-2.5">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              <Server
                className={`size-3 ${isXeon ? "text-sky-400" : "text-red-400"}`}
                aria-hidden="true"
              />
              <span>Memory</span>
            </span>
            <span className="mt-1 block font-mono text-xs font-semibold text-white">
              {plan.ram.replace(" (Unshared)", "")}
            </span>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#04050A]/90 px-3 py-2.5">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              <HardDrive
                className={`size-3 ${isXeon ? "text-sky-400" : "text-red-400"}`}
                aria-hidden="true"
              />
              <span>Storage</span>
            </span>
            <span className="mt-1 block font-mono text-xs font-semibold text-white">
              {plan.storage}
            </span>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#04050A]/90 px-3 py-2.5">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              <Network
                className={`size-3 ${isXeon ? "text-sky-400" : "text-red-400"}`}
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
        <ul className="mt-3.5 space-y-1.5 text-[11px] text-zinc-300 mb-5">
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
      </div>

      {/* Actions */}
      <div className="relative z-10 space-y-2">
        <button
          type="button"
          onClick={() => onConfigure(plan)}
          className={`w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl font-bold py-2.5 px-4 text-sm transition-all duration-150 cursor-pointer ${
            isXeon
              ? "bg-gradient-to-r from-[#0071C5] to-[#0284C7] hover:from-[#0284C7] hover:to-[#0EA5E9] text-white shadow-[0_6px_22px_rgba(0,113,197,0.35)]"
              : "bg-gradient-to-r from-[#ED1C24] to-[#B91C1C] hover:from-red-500 hover:to-red-700 text-white shadow-[0_6px_22px_rgba(237,28,36,0.3)] hover:shadow-[0_8px_28px_rgba(237,28,36,0.5)]"
          }`}
        >
          <span>Deploy {plan.name}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300"
        >
          <MessageCircle className="size-3.5" aria-hidden="true" />
          <span>Order on WhatsApp</span>
        </a>
      </div>
    </article>
  );
}

export function SparrowxInfraEngine() {
  const [isolation, setIsolation] = useState<IsolationView>("vps");
  const [processorFilter, setProcessorFilter] = useState<ProcessorFilter>("all");
  const [region, setRegion] = useState<InfraRegionId>("sg-sin");
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");
  const [catalogView, setCatalogView] = useState<"cards" | "table">("cards");
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const tableCaptionId = useId();
  const faqHeadingId = useId();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash.toLowerCase();
    if (!hash) return;
    if (hash === "#vds") {
      setIsolation("vds");
      setCatalogView("cards");
    } else if (hash === "#vps" || hash === "#pricing" || hash === "#catalog") {
      setIsolation("vps");
    } else if (hash === "#compare") {
      setIsolation("all");
      setCatalogView("table");
    }
  }, []);

  const openConfigurator = (plan: InfraServerPlan) => {
    const targetRegion = plan.regions.includes(region) ? region : (plan.regions[0] ?? "sg-sin");
    if (typeof window !== "undefined") {
      const qs = new URLSearchParams({
        plan: plan.id,
        region: targetRegion,
        cycle: billingCycle,
        currency,
      });
      window.location.assign(`/infra/configure?${qs.toString()}`);
    }
  };

  const jumpToPlans = (
    targetIsolation: IsolationView,
    targetProcessor: ProcessorFilter = "all",
    targetView: "cards" | "table" = "cards",
    scrollTargetId = "pricing-controls",
  ) => {
    setIsolation(targetIsolation);
    setProcessorFilter(targetProcessor);
    setCatalogView(targetIsolation === "all" ? "table" : targetView);
    setTimeout(() => {
      document.getElementById(scrollTargetId)?.scrollIntoView({ behavior: "smooth" });
    }, 60);
  };

  const activeRegionObj =
    INFRA_REGIONS.find((r) => r.id === region) ?? INFRA_REGIONS[0]!;

  const ryzenVpsPlans = useMemo(
    () => INFRA_PLANS.filter((p) => p.category === "vps" && p.processorTier === "ryzen-9950x"),
    [],
  );

  const ryzenVdsPlans = useMemo(
    () => INFRA_PLANS.filter((p) => p.category === "vds" && p.processorTier === "ryzen-9950x"),
    [],
  );

  const tablePlans = useMemo(() => {
    return INFRA_PLANS.filter((p) => {
      if (isolation !== "all" && p.category !== isolation) return false;
      if (processorFilter !== "all" && p.processorTier !== processorFilter) return false;
      return true;
    });
  }, [isolation, processorFilter]);

  const activeTierForCards: "vps" | "vds" = isolation === "vds" ? "vds" : "vps";
  const showRyzenSection =
    catalogView === "cards" &&
    isolation !== "all" &&
    (processorFilter === "all" || processorFilter === "ryzen-9950x");
  const showXeonSection =
    catalogView === "cards" &&
    isolation !== "all" &&
    (processorFilter === "all" || processorFilter === "xeon-gold");

  return (
    <div className="min-h-screen bg-[#020307] text-[#F4F6FA] flex flex-col selection:bg-sky-400 selection:text-black">
      {/* Compact Single-Line Sticky Header */}
      <header
        className={`fixed top-0 inset-x-0 z-50 transition-colors duration-200 ${
          scrolled
            ? "bg-[#020307]/92 backdrop-blur-xl border-b border-white/12 shadow-[0_12px_36px_rgba(0,0,0,0.6)]"
            : "bg-transparent border-b border-transparent"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="#top"
            className="flex items-center gap-2.5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 rounded-sm"
          >
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX Cloud Infra"
              width={32}
              height={32}
              className="size-8 object-contain shrink-0"
            />
            <span className="text-lg font-extrabold tracking-tight text-white">
              SparrowX <span className="text-sky-400">Infra</span>
            </span>
          </a>

          <nav
            aria-label="Cloud Infra Navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-300"
          >
            <a href="#processors" className="hover:text-white transition-colors duration-150">
              Xeon vs Ryzen
            </a>
            <button
              type="button"
              onClick={() => jumpToPlans("vps", "all", "cards")}
              className="whitespace-nowrap text-sky-300 font-semibold hover:text-sky-200 transition-colors duration-150 cursor-pointer"
            >
              VPS Plans
            </button>
            <button
              type="button"
              onClick={() => jumpToPlans("vds", "all", "cards")}
              className="whitespace-nowrap text-red-400 font-semibold hover:text-red-300 transition-colors duration-150 cursor-pointer"
            >
              Dedicated VDS
            </button>
            <a href="#looking-glass" className="whitespace-nowrap hover:text-white transition-colors duration-150">
              APAC Latency
            </a>
            <a href="#guarantees" className="whitespace-nowrap hover:text-white transition-colors duration-150">
              Transparency
            </a>
            <a
              href={buildMasterHref("/")}
              className="whitespace-nowrap hover:text-white transition-colors duration-150"
            >
              Ecosystem
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href="/infra/dashboard"
              className="whitespace-nowrap inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-[#0B0E15] hover:bg-white hover:text-black px-3 py-2 text-xs sm:text-sm font-semibold text-white transition-colors duration-150"
            >
              <span>Dashboard</span>
              <ArrowUpRight className="size-4" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => jumpToPlans(activeTierForCards, "all", "cards")}
              className="hidden lg:inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-3.5 py-2 text-xs sm:text-sm font-semibold text-black transition-colors duration-150 cursor-pointer"
            >
              <span>Deploy server</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileMenuOpen}
              className="md:hidden size-10 rounded-lg border border-white/15 bg-[#0B0E15] grid place-items-center text-white cursor-pointer"
            >
              {mobileMenuOpen ? (
                <X className="size-5" aria-hidden="true" />
              ) : (
                <Menu className="size-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-white/10 bg-[#05060A]/98 backdrop-blur-xl px-4 py-4 space-y-2 text-sm">
            <a
              href="#processors"
              onClick={() => setMobileMenuOpen(false)}
              className="block rounded-lg px-3 py-2.5 text-zinc-200 hover:bg-white/10"
            >
              Xeon Gold vs Ryzen 9 9950X
            </a>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                jumpToPlans("vps", "all", "cards");
              }}
              className="w-full text-left block rounded-lg px-3 py-2.5 text-sky-300 font-semibold hover:bg-white/10 cursor-pointer"
            >
              Strategic VPS Plans (8)
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                jumpToPlans("vds", "all", "cards");
              }}
              className="w-full text-left block rounded-lg px-3 py-2.5 text-red-400 font-semibold hover:bg-white/10 cursor-pointer"
            >
              Dedicated VDS Plans (8)
            </button>
            <a
              href="#looking-glass"
              onClick={() => setMobileMenuOpen(false)}
              className="block rounded-lg px-3 py-2.5 text-zinc-200 hover:bg-white/10"
            >
              Singapore &amp; Sydney Latency Probe
            </a>
            <a
              href="#guarantees"
              onClick={() => setMobileMenuOpen(false)}
              className="block rounded-lg px-3 py-2.5 text-zinc-200 hover:bg-white/10"
            >
              Honest Resource Guarantees
            </a>
            <a
              href="/infra/dashboard"
              onClick={() => setMobileMenuOpen(false)}
              className="block rounded-lg px-3 py-2.5 text-sky-300 font-semibold hover:bg-white/10"
            >
              Cloud Dashboard
            </a>
          </div>
        )}
      </header>

      <main id="top" className="flex-1">
        {/* HERO: Honest APAC Compute Positioning + Preserved 3D Floating Server Hardware */}
        <section className="relative overflow-hidden pt-20 pb-14 sm:pt-24 sm:pb-20 border-b border-white/10">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(ellipse 75% 55% at 70% 35%, rgba(237, 28, 36, 0.08), rgba(56, 189, 248, 0.07) 42%, transparent 72%)",
            }}
          />

          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-center">
              {/* Left Column */}
              <div className="lg:col-span-7 space-y-6 text-left">
                <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-semibold text-emerald-300">
                  <Globe className="size-3.5" aria-hidden="true" />
                  <span>Unified APAC Pricing · Singapore &amp; Sydney, Australia</span>
                  <span className="text-white/30">·</span>
                  <span className="text-white font-bold">0% Sydney Surcharge</span>
                </div>

                <h1 className="text-3xl sm:text-5xl lg:text-[3.5rem] font-extrabold tracking-tight text-white leading-[1.06] text-balance">
                  Honest APAC Cloud Compute. Matched to Your Exact Workload.
                </h1>

                <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-2xl">
                  Deploy <strong className="text-white">Intel Xeon Gold</strong> (Budget-Friendly Game Hosting &amp; Enterprise Core) or{" "}
                  <strong className="text-white">AMD Ryzen 9 9950X</strong> (up to 5.7 GHz Extreme Clock) across our{" "}
                  <strong className="text-white">Singapore and Sydney APAC infrastructure nodes</strong> — with KVM hardware virtualization, enterprise RAID/NVMe storage, clear VPS vs. VDS resource boundaries, and zero surprise overage fees.
                </p>

                {/* Honest Trust Badges */}
                <div className="flex flex-wrap gap-2 text-xs font-mono">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-zinc-200">
                    <ShieldCheck className="size-3.5 text-sky-400" aria-hidden="true" />
                    Always-On L3/L4 DDoS Shield
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-zinc-200">
                    <Network className="size-3.5 text-emerald-400" aria-hidden="true" />
                    Soft-Cap Bandwidth (No Overage Fees)
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-zinc-200">
                    <RefreshCw className="size-3.5 text-amber-400" aria-hidden="true" />
                    7-Day Refund + Free Migration
                  </span>
                </div>

                {/* CTA Row */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => jumpToPlans("vps", "all", "cards")}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-black font-bold px-6 py-3 text-sm transition-all shadow-[0_6px_24px_rgba(56,189,248,0.3)] cursor-pointer"
                  >
                    <span>Explore 16 APAC Plans</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                  <a
                    href="#looking-glass"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] text-white font-semibold px-5 py-3 text-sm transition-colors"
                  >
                    <span>Test Singapore &amp; Sydney Ping</span>
                  </a>
                </div>
              </div>

              {/* Right Column: Preserved 3D Server Hardware Render */}
              <div className="lg:col-span-5 relative flex flex-col items-center justify-center">
                <div className="relative w-full max-w-lg lg:max-w-none">
                  <Floating3DVisual
                    src="/3d/cloud-infra-server.jpg"
                    alt="3D floating SparrowX APAC compute cluster with high-density blades and fiber uplinks"
                    accent="cyan"
                    size="hero"
                    priority="lcp"
                    className="w-full relative z-10"
                    width={640}
                    height={640}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: WORKLOAD-MATCHED PROCESSOR TIERS (XEON GOLD vs RYZEN 9 9950X) */}
        <section
          id="processors"
          className="scroll-mt-20 py-14 sm:py-20 px-4 sm:px-6 max-w-7xl mx-auto border-b border-white/10"
        >
          <div className="max-w-3xl space-y-2.5">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.22em] text-sky-400">
              Split Positioning by Workload
            </p>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
              Two Processor Lines. Zero Guesswork.
            </h2>
            <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
              Match your silicon to how your software actually runs — both available in{" "}
              <strong className="text-zinc-200">Singapore</strong> and{" "}
              <strong className="text-zinc-200">Sydney, Australia</strong> at identical prices.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Intel Xeon Gold — Enterprise Core */}
            <article className="group relative overflow-hidden rounded-2xl border border-[#0071C5]/40 bg-gradient-to-br from-[#081526]/95 via-[#050A14] to-[#030509] p-6 sm:p-7 flex flex-col justify-between gap-6">
              <HardwarePinGridWatermark accent="blue" />
              <div className="relative z-10 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <IntelXeonChipPinIcon className="size-16" />
                    <div>
                      <span className="inline-flex items-center rounded-md border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-sky-300">
                        Budget Game Hosting &amp; Enterprise Core
                      </span>
                      <h3 className="mt-1 text-2xl font-extrabold text-white">
                        Intel Xeon Gold Series
                      </h3>
                    </div>
                  </div>
                </div>

                <p className="text-sm text-zinc-300 leading-relaxed">
                  Best value per GB of RAM for <strong className="text-white">budget-friendly game server hosting</strong> (SA-MP, Minecraft SMP, Terraria, Valheim, Palworld, multi-server hubs) plus <strong className="text-white">databases, Docker stacks, web apps, and 24/7 business workloads</strong>.
                </p>

                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-zinc-300 pt-2 border-t border-white/10">
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span>25–30% lower cost for RAM-heavy games</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span>4 GB – 64 GB Enterprise ECC RAM</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span>Always-on L3/L4 DDoS &amp; NVMe/RAID</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span>VPS &amp; 1:1 Pinned Core VDS tiers</span>
                  </li>
                </ul>
              </div>

              <div className="relative z-10 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
                <div className="tabular-nums text-xs text-zinc-400">
                  <span className="block">
                    VPS from{" "}
                    <strong className="text-white text-base">
                      {currency === "INR" ? "₹699" : "$8"}
                    </strong>{" "}
                    <span className="text-sky-300">
                      / {currency === "INR" ? "$8" : "₹699"}
                    </span>
                  </span>
                  <span className="block mt-0.5">
                    VDS from{" "}
                    <strong className="text-white text-base">
                      {currency === "INR" ? "₹1,999" : "$24"}
                    </strong>{" "}
                    <span className="text-sky-300">
                      / {currency === "INR" ? "$24" : "₹1,999"}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => jumpToPlans(activeTierForCards, "xeon-gold", "cards", "xeon-gold-plans")}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0071C5] hover:bg-[#0284C7] px-4 py-2 text-xs sm:text-sm font-bold text-white transition-colors cursor-pointer"
                >
                  <span>View Xeon Gold Plans</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              </div>
            </article>

            {/* AMD Ryzen 9 9950X — Extreme Clock */}
            <article className="group relative overflow-hidden rounded-2xl border border-red-500/40 bg-gradient-to-br from-[#1B0A0F]/95 via-[#0B0609] to-[#030408] p-6 sm:p-7 flex flex-col justify-between gap-6">
              <HardwarePinGridWatermark accent="red" />
              <div className="relative z-10 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <RyzenChipPinIcon className="size-16" />
                    <div>
                      <span className="inline-flex items-center rounded-md border border-red-500/35 bg-red-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-red-300">
                        Extreme Clock · Up to 5.7 GHz
                      </span>
                      <h3 className="mt-1 text-2xl font-extrabold text-white">
                        AMD Ryzen 9 9950X Series
                      </h3>
                    </div>
                  </div>
                </div>

                <p className="text-sm text-zinc-300 leading-relaxed">
                  Built for <strong className="text-white">raw single-thread speed</strong> — game servers (Minecraft, Rust, FiveM, SA-MP), trading bots, real-time APIs, and CI/CD build runners where clock speed eliminates tick lag.
                </p>

                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-zinc-300 pt-2 border-t border-white/10">
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-red-400 shrink-0" aria-hidden="true" />
                    <span>Up to 5.7 GHz boost clock silicon</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-red-400 shrink-0" aria-hidden="true" />
                    <span>DDR5 Memory + Gen4 NVMe Storage</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-red-400 shrink-0" aria-hidden="true" />
                    <span>Zero tick-lag for high-player nodes</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-red-400 shrink-0" aria-hidden="true" />
                    <span>VPS &amp; 1:1 Pinned Core VDS tiers</span>
                  </li>
                </ul>
              </div>

              <div className="relative z-10 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
                <div className="tabular-nums text-xs text-zinc-400">
                  <span className="block">
                    VPS from{" "}
                    <strong className="text-white text-base">
                      {currency === "INR" ? "₹949" : "$11"}
                    </strong>{" "}
                    <span className="text-red-300">
                      / {currency === "INR" ? "$11" : "₹949"}
                    </span>
                  </span>
                  <span className="block mt-0.5">
                    VDS from{" "}
                    <strong className="text-white text-base">
                      {currency === "INR" ? "₹2,699" : "$32"}
                    </strong>{" "}
                    <span className="text-red-300">
                      / {currency === "INR" ? "$32" : "₹2,699"}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => jumpToPlans(activeTierForCards, "ryzen-9950x", "cards", "ryzen-plans")}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#ED1C24] to-[#B91C1C] hover:from-red-500 hover:to-red-700 px-4 py-2 text-xs sm:text-sm font-bold text-white transition-colors cursor-pointer"
                >
                  <span>View Ryzen 9950X Plans</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              </div>
            </article>
          </div>
        </section>

        {/* SECTION 3: CLEAR VPS vs VDS BOUNDARY + UNIFIED APAC PRICING CONTROLS */}
        <section
          id="pillars"
          className="scroll-mt-20 py-14 sm:py-16 px-4 sm:px-6 max-w-7xl mx-auto"
        >
          <div className="max-w-3xl space-y-2.5">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.22em] text-emerald-400">
              Clear VPS vs. VDS Resource Boundary
            </p>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
              Choose Fair-Share Agility or 1:1 Pinned Silicon
            </h2>
            <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
              We state CPU sharing, port speeds, monthly transfer caps, and IP allocation upfront — no vague &ldquo;unlimited&rdquo; disclaimers.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-6">
            {ISOLATION_CARDS.map((card) => {
              const isSelected = isolation === card.id;
              return (
                <article
                  key={card.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={() => jumpToPlans(card.id, "all", "cards")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      jumpToPlans(card.id, "all", "cards");
                    }
                  }}
                  className={`group rounded-2xl border p-6 flex flex-col justify-between gap-6 transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    isSelected
                      ? "border-sky-400 bg-[#0D1524] shadow-[0_0_32px_rgba(56,189,248,0.18)]"
                      : "border-white/12 bg-[#0B0E15] hover:border-white/30"
                  }`}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
                    <div className="sm:col-span-5">
                      <Floating3DVisual
                        src={card.image}
                        alt={`${card.title} 3D hardware isolation visual`}
                        accent={card.accent}
                        size="sm"
                        priority="lazy"
                        width={280}
                        height={280}
                      />
                    </div>
                    <div className="sm:col-span-7 space-y-2">
                      <h3 className="text-2xl font-extrabold text-white">{card.title}</h3>
                      <p className="text-xs font-mono font-semibold text-sky-300">
                        {card.subtitle}
                      </p>
                      <p className="text-sm text-zinc-400 leading-relaxed">{card.summary}</p>
                    </div>
                  </div>

                  <ul className="space-y-2 text-xs sm:text-sm text-zinc-300 pt-4 border-t border-white/10">
                    {card.specs.map((spec) => (
                      <li key={spec} className="flex items-start gap-2.5">
                        <Check className="size-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{spec}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="pt-4 border-t border-white/10 flex items-center justify-between gap-4">
                    <div className="tabular-nums">
                      <span className="block text-xs text-zinc-400">Starting at</span>
                      <span className="text-2xl font-extrabold text-white">
                        {currency === "USD"
                          ? `$${card.startingUsd}`
                          : `₹${card.startingInr.toLocaleString("en-IN")}`}
                      </span>
                      <span className="text-xs font-mono text-sky-300 ml-1.5">
                        ({currency === "USD"
                          ? `₹${card.startingInr.toLocaleString("en-IN")}`
                          : `$${card.startingUsd}`})
                      </span>
                      <span className="text-xs text-zinc-400">/mo</span>
                    </div>

                    <span
                      className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border px-4 py-2 text-xs sm:text-sm font-bold transition-colors ${
                        isSelected
                          ? "border-sky-400 bg-sky-400 text-black"
                          : "border-white/20 bg-white/5 group-hover:bg-white group-hover:text-black text-white"
                      }`}
                    >
                      <span>{isSelected ? `Viewing 8 ${card.id.toUpperCase()} Plans` : `View 8 ${card.id.toUpperCase()} Plans`}</span>
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </span>
                  </div>
                </article>
              );
            })}
          </div>

          {/* UNIFIED PRICING CONTROL BAR */}
          <div
            id="pricing-controls"
            className="mt-10 scroll-mt-24 rounded-2xl border border-white/12 bg-[#080B13]/95 p-4 sm:p-5 backdrop-blur-xl space-y-4"
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              {/* Primary Isolation Tablist */}
              <div
                role="tablist"
                aria-label="Select server tier"
                className="flex flex-wrap items-center gap-1.5"
              >
                {(
                  [
                    { id: "vps", label: "Cloud VPS (8 Plans)" },
                    { id: "vds", label: "Dedicated VDS (8 Plans)" },
                    { id: "all", label: "Compare All 16 Plans" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isolation === tab.id}
                    onClick={() => {
                      setIsolation(tab.id);
                      if (tab.id === "all") setCatalogView("table");
                    }}
                    className={`spx-infra-tab min-h-[42px] rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                      isolation === tab.id
                        ? "bg-white text-black font-bold"
                        : "border border-white/10 bg-white/[0.03] text-zinc-300 hover:text-white"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Billing Cycle (-15% / -20%) + Currency + Cards/Table Switch */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div
                  role="radiogroup"
                  aria-label="Billing cycle"
                  className="inline-flex rounded-xl border border-white/15 bg-[#04060B] p-1"
                >
                  {BILLING_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={billingCycle === opt.id}
                      onClick={() => setBillingCycle(opt.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        billingCycle === opt.id
                          ? "bg-sky-400 text-black font-bold"
                          : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {opt.badge && (
                        <span
                          className={`rounded px-1 py-0.5 font-mono text-[10px] font-bold ${
                            billingCycle === opt.id
                              ? "bg-black/20 text-black"
                              : "bg-emerald-500/15 text-emerald-300"
                          }`}
                        >
                          {opt.badge}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                <div
                  role="radiogroup"
                  aria-label="Primary display currency"
                  className="inline-flex rounded-xl border border-white/15 bg-[#04060B] p-1"
                >
                  {(["INR", "USD"] as const).map((cur) => (
                    <button
                      key={cur}
                      type="button"
                      role="radio"
                      aria-checked={currency === cur}
                      onClick={() => setCurrency(cur)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        currency === cur
                          ? "bg-white text-black font-bold"
                          : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      {cur === "USD" ? "USD ($)" : "INR (₹)"}
                    </button>
                  ))}
                </div>

                {isolation !== "all" && (
                  <div
                    role="radiogroup"
                    aria-label="Catalog view style"
                    className="inline-flex rounded-xl border border-white/15 bg-[#04060B] p-1"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={catalogView === "cards"}
                      onClick={() => setCatalogView("cards")}
                      className={`rounded-lg p-1.5 transition-colors cursor-pointer ${
                        catalogView === "cards"
                          ? "bg-white text-black"
                          : "text-zinc-400 hover:text-white"
                      }`}
                      aria-label="3D Hardware Cards View"
                      title="3D Hardware Cards View"
                    >
                      <LayoutGrid className="size-4" />
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={catalogView === "table"}
                      onClick={() => setCatalogView("table")}
                      className={`rounded-lg p-1.5 transition-colors cursor-pointer ${
                        catalogView === "table"
                          ? "bg-white text-black"
                          : "text-zinc-400 hover:text-white"
                      }`}
                      aria-label="Full Spec Table View"
                      title="Full Spec Table View"
                    >
                      <List className="size-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Unified APAC Location Bar + Processor Filter */}
            <div className="pt-3 border-t border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                  APAC Node:
                </span>
                {INFRA_REGIONS.map((r) => {
                  const active = region === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setRegion(r.id)}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? "border-emerald-400/60 bg-emerald-500/15 text-white"
                          : "border-white/10 bg-white/[0.02] text-zinc-300 hover:border-white/25 hover:text-white"
                      }`}
                    >
                      <span>{r.flag}</span>
                      <span>{r.name}</span>
                      <span className="font-mono text-[10px] text-emerald-300">({r.code})</span>
                    </button>
                  );
                })}
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] text-emerald-300">
                  Same price · 0% Sydney surcharge
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: "All Processors" },
                    { id: "xeon-gold", label: "Intel Xeon Gold" },
                    { id: "ryzen-9950x", label: "AMD Ryzen 9 9950X" },
                  ] as const
                ).map((pf) => (
                  <button
                    key={pf.id}
                    type="button"
                    onClick={() => setProcessorFilter(pf.id)}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      processorFilter === pf.id
                        ? "bg-white/15 text-white border border-white/25 font-semibold"
                        : "text-zinc-400 border border-transparent hover:text-white"
                    }`}
                  >
                    {pf.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4A: AMD RYZEN 9 9950X CARDS (PRESERVES 3D FLOATING RYZEN CHIP + CHIP PIN ICONS) */}
        {showRyzenSection && (
          <section
            id="ryzen-plans"
            aria-labelledby="ryzen-plans-heading"
            className="relative scroll-mt-24 py-12 sm:py-16 px-4 sm:px-6 max-w-7xl mx-auto border-t border-red-500/25"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,rgba(237,28,36,0.14),transparent_70%)]"
            />

            <div className="relative mb-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-8 space-y-4">
                <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-red-500/40 bg-red-500/10 px-3.5 py-1 text-xs font-semibold text-red-300">
                  <Zap className="size-3.5 text-red-400" aria-hidden="true" />
                  <span>AMD Ryzen™ 9 9950X · Extreme Clock (Up to 5.7 GHz)</span>
                  <span className="text-white/30">·</span>
                  <span className="text-amber-300">
                    {activeTierForCards === "vds" ? "1:1 Pinned Physical Cores" : "Fair-Share Burst vCPUs"}
                  </span>
                </div>

                <h2
                  id="ryzen-plans-heading"
                  className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white"
                >
                  AMD Ryzen 9 9950X{" "}
                  <span className="text-red-400">
                    {activeTierForCards === "vds" ? "Dedicated VDS" : "Cloud VPS"}
                  </span>
                </h2>

                <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-2xl">
                  High-clock <strong className="text-white">AMD Ryzen 9 9950X (up to 5.7 GHz)</strong> with DDR5 RAM and Gen4 NVMe storage — engineered for game servers (Minecraft, Rust, FiveM, SA-MP), trading bots, real-time APIs, and CI/CD runners where single-thread speed eliminates tick lag.
                </p>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-1 font-mono text-red-200">
                    {activeRegionObj.flag} {activeRegionObj.name} ({activeRegionObj.code}) · Unified APAC Price
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1 font-mono text-zinc-300">
                    {activeTierForCards === "vds"
                      ? "1 Dedicated IPv4 Included · Priority 1 Gbps Port"
                      : `IPv6 + NAT IPv4 · Dedicated IPv4 +₹${DEDICATED_IPV4_ADDON_INR} / $${DEDICATED_IPV4_ADDON_USD.toFixed(2)}/mo`}
                  </span>
                </div>
              </div>

              {/* Right Column: Interactive 3D Floating AMD Ryzen 9 9950X Processor (PRESERVED!) */}
              <div className="lg:col-span-4 flex flex-col items-center lg:items-end">
                <div className="relative w-full max-w-[260px] sm:max-w-[300px]">
                  <div className="pointer-events-none absolute -inset-4 bg-gradient-to-r from-red-600/25 via-red-500/15 to-transparent blur-2xl rounded-3xl" />
                  <Real3DProcessorChip
                    variant="ryzen"
                    alt="Interactive 3D AMD Ryzen 9 9950X Processor"
                    size="md"
                  />
                </div>
                <span className="mt-1 font-mono text-[10px] uppercase tracking-widest text-red-300/70">
                  Drag to inspect 3D Ryzen 9 9950X silicon
                </span>
              </div>
            </div>

            {/* 4-Column Ryzen 9 9950X Card Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-2">
              {(activeTierForCards === "vds" ? ryzenVdsPlans : ryzenVpsPlans).map((plan) => (
                <InfraPriceCard
                  key={plan.id}
                  plan={plan}
                  currency={currency}
                  billingCycle={billingCycle}
                  selectedRegion={region}
                  onConfigure={openConfigurator}
                />
              ))}
            </div>
          </section>
        )}

        {/* SECTION 4B: INTEL XEON GOLD CARDS (PRESERVES 3D FLOATING XEON CHIP + CHIP PIN ICONS) */}
        {showXeonSection && (
          <IntelXeonGoldPricingSection
            currency={currency}
            billingCycle={billingCycle}
            selectedRegion={region}
            forcedTier={activeTierForCards}
            onConfigurePlan={openConfigurator}
          />
        )}

        {/* SECTION 4C: ACCESSIBLE RESPONSIVE COMPARISON TABLE (ALL 16 PLANS OR FILTERED) */}
        {(catalogView === "table" || isolation === "all") && (
          <section
            id="compare"
            aria-labelledby="compare-heading"
            className="scroll-mt-24 border-t border-white/10 bg-[#060911] py-14 sm:py-16 px-4 sm:px-6"
          >
            <div className="max-w-7xl mx-auto space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-sky-400">
                    Complete Transparent Price Sheet
                  </p>
                  <h2 id="compare-heading" className="mt-1 text-2xl sm:text-3xl font-extrabold text-white">
                    {isolation === "all"
                      ? "All 16 APAC VPS & VDS Plans"
                      : isolation === "vds"
                        ? "Dedicated VDS Price List (1:1 Pinned Cores)"
                        : "Strategic VPS Price List (Fair-Share vCPU)"}
                  </h2>
                  <p className="mt-1 text-sm text-zinc-400">
                    Unified pricing for {activeRegionObj.flag} {activeRegionObj.name} and all APAC nodes · Dual USD &amp; INR shown · Soft 10 Mbps throttling after monthly quota.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsolation(activeTierForCards);
                    setCatalogView("cards");
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-4 py-2 text-xs font-semibold text-white cursor-pointer self-start sm:self-auto"
                >
                  <LayoutGrid className="size-4" aria-hidden="true" />
                  <span>Switch to 3D Hardware Cards</span>
                </button>
              </div>

              <div
                tabIndex={0}
                role="region"
                aria-labelledby={tableCaptionId}
                className="spx-infra-table-wrap rounded-2xl border border-white/12 bg-[#0B0E15] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                <table className="spx-infra-table text-left text-sm">
                  <caption id={tableCaptionId} className="sr-only">
                    SparrowX Cloud Infra VPS and VDS price list in Singapore and Sydney, Australia
                  </caption>
                  <thead className="bg-[#101520] text-zinc-300 border-b border-white/10">
                    <tr>
                      <th scope="col" className="px-4 py-3.5 font-semibold">Plan</th>
                      <th scope="col" className="px-4 py-3.5 font-semibold">Processor Tier</th>
                      <th scope="col" className="px-4 py-3.5 font-semibold">vCPU / Cores</th>
                      <th scope="col" className="px-4 py-3.5 font-semibold">Memory</th>
                      <th scope="col" className="px-4 py-3.5 font-semibold">Storage</th>
                      <th scope="col" className="px-4 py-3.5 font-semibold">Transfer</th>
                      <th scope="col" className="px-4 py-3.5 font-semibold text-right">Price (USD / INR)</th>
                      <th scope="col" className="px-4 py-3.5 font-semibold">Best For</th>
                      <th scope="col" className="px-4 py-3.5 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.07]">
                    {tablePlans.map((plan) => {
                      const usd = computePlanPrice(plan, "USD", billingCycle);
                      const inr = computePlanPrice(plan, "INR", billingCycle);
                      const isXeon = plan.processorTier === "xeon-gold";
                      return (
                        <tr
                          key={plan.id}
                          className="hover:bg-white/[0.03] transition-colors duration-150"
                        >
                          <th scope="row" className="px-4 py-3.5 font-normal align-middle whitespace-nowrap">
                            <div className="font-bold text-white">{plan.name}</div>
                            <div className="text-[11px] font-mono text-zinc-400">
                              {plan.isVds ? "VDS · 1 IPv4 Incl." : "VPS · Fair-Share"}
                            </div>
                          </th>
                          <td className="px-4 py-3.5 align-middle whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                isXeon
                                  ? "border-sky-400/30 bg-sky-400/10 text-sky-300"
                                  : "border-red-500/30 bg-red-500/10 text-red-300"
                              }`}
                            >
                              {plan.cpuModel}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 align-middle font-mono text-xs text-zinc-200 whitespace-nowrap">
                            {plan.coresThreads}
                          </td>
                          <td className="px-4 py-3.5 align-middle font-mono text-xs text-zinc-200 whitespace-nowrap">
                            {plan.ram.replace(" (Unshared)", "")}
                          </td>
                          <td className="px-4 py-3.5 align-middle font-mono text-xs text-zinc-200 whitespace-nowrap">
                            {plan.storage}
                          </td>
                          <td className="px-4 py-3.5 align-middle font-mono text-xs text-zinc-200 whitespace-nowrap">
                            <div>{plan.transferTb} TB</div>
                            <div className="text-[10px] text-zinc-500">10 Mbps soft cap</div>
                          </td>
                          <td className="px-4 py-3.5 align-middle text-right tabular-nums whitespace-nowrap">
                            <div className="font-bold text-white">
                              {currency === "INR" ? inr.formattedMonthly : usd.formattedMonthly}{" "}
                              <span className="text-zinc-500 font-normal">/</span>{" "}
                              <span className="text-sky-300">
                                {currency === "INR" ? usd.formattedMonthly : inr.formattedMonthly}
                              </span>
                            </div>
                            <div className="text-[10px] font-mono text-zinc-500">
                              per month{usd.discountPct > 0 ? ` (-${usd.discountPct}%)` : ""}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 align-middle text-xs text-zinc-300 max-w-[230px]">
                            {plan.bestFor}
                          </td>
                          <td className="px-4 py-3.5 align-middle text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openConfigurator(plan)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-3.5 py-2 text-xs font-bold text-black transition-colors cursor-pointer"
                            >
                              <span>Deploy</span>
                              <ArrowRight className="size-3.5" aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PurchasePolicyNotice className="max-w-2xl mx-auto" />
            </div>
          </section>
        )}

        {/* SECTION 5: THREE HIGH-TRUST LAUNCH CONVERSION GUARANTEES + TRANSPARENCY FAQ */}
        <section
          id="guarantees"
          className="scroll-mt-20 border-t border-white/10 py-16 sm:py-20 px-4 sm:px-6 max-w-7xl mx-auto"
        >
          <div className="max-w-3xl space-y-2.5">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.22em] text-emerald-400">
              Built for Long-Term Developer Trust
            </p>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
              Zero Fine-Print Surprises. Every Term Stated Upfront.
            </h2>
            <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
              Whether you are moving from another host or launching a new APAC game or SaaS cluster, our resource and billing terms stay transparent from day one.
            </p>
          </div>

          {/* 3 High-Trust Launch Tactics */}
          <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-b from-emerald-950/25 to-[#070A10] p-6 space-y-3">
              <div className="size-11 rounded-xl border border-emerald-500/35 bg-emerald-500/15 grid place-items-center text-emerald-300">
                <RefreshCw className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-lg font-bold text-white">
                7-Day Refund + Free Migration
              </h3>
              <p className="text-sm text-zinc-300 leading-relaxed">
                Try SparrowX risk-free with a <strong className="text-white">7-day no-questions refund</strong> on first-time VPS orders (excluding abuse/DDoS events) plus complimentary initial data transfer from your previous host.
              </p>
            </div>

            <div className="rounded-2xl border border-sky-400/30 bg-gradient-to-b from-sky-950/25 to-[#070A10] p-6 space-y-3">
              <div className="size-11 rounded-xl border border-sky-400/35 bg-sky-400/15 grid place-items-center text-sky-300">
                <Network className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-lg font-bold text-white">
                Soft-Cap Bandwidth (No Overage Bills)
              </h3>
              <p className="text-sm text-zinc-300 leading-relaxed">
                Exact monthly quotas (1 TB–12 TB) are stated clearly upfront. After quota exhaustion, your port softly throttles to <strong className="text-white">10 Mbps</strong> — never unexpected per-GB overage invoices.
              </p>
            </div>

            <div className="rounded-2xl border border-amber-400/30 bg-gradient-to-b from-amber-950/25 to-[#070A10] p-6 space-y-3">
              <div className="size-11 rounded-xl border border-amber-400/35 bg-amber-400/15 grid place-items-center text-amber-300">
                <Sparkles className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-lg font-bold text-white">
                15% Quarterly / 20% Annual Savings
              </h3>
              <p className="text-sm text-zinc-300 leading-relaxed">
                Lock in predictable APAC infrastructure pricing with <strong className="text-white">15% off quarterly</strong> and <strong className="text-white">20% off annual</strong> billing across both Singapore and Sydney, Australia.
              </p>
            </div>
          </div>

          {/* Native <details> Transparency Accordion (modern-web-guidance compliant) */}
          <div
            aria-labelledby={faqHeadingId}
            className="spx-infra-faq mt-12 rounded-2xl border border-white/10 bg-[#080B13] p-6 sm:p-8"
          >
            <h3 id={faqHeadingId} className="text-xl font-bold text-white mb-5">
              Honest Resource &amp; Billing FAQ
            </h3>
            <div className="divide-y divide-white/10">
              {TRANSPARENCY_FAQS.map((item) => (
                <details key={item.q} className="py-3.5 group">
                  <summary className="text-sm sm:text-base font-semibold text-zinc-100 hover:text-sky-300 transition-colors">
                    {item.q}
                  </summary>
                  <p className="mt-2.5 pl-5 text-sm text-zinc-400 leading-relaxed">
                    {item.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 6: PRE-SALE LOOKING GLASS & LIVE APAC LATENCY PROBE */}
        <section
          id="looking-glass"
          className="scroll-mt-20 border-t border-white/10 bg-[#050810] py-16 sm:py-20 px-4 sm:px-6"
        >
          <div className="max-w-7xl mx-auto space-y-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2">
                <p className="font-mono text-xs font-semibold uppercase tracking-[0.22em] text-sky-400">
                  Pre-Sale Looking Glass &amp; Latency Verification
                </p>
                <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                  Verify Real-World Ping to Singapore &amp; Sydney Before You Pay
                </h2>
                <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
                  Test live round-trip latency from your network to our Singapore (SEA &amp; India Hub) and Sydney, Australia (Oceania / ANZ Hub) infrastructure nodes.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 font-mono text-xs">
                {INFRA_REGIONS.map((r) => (
                  <span
                    key={`lg-${r.id}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0E15] px-3 py-2 text-zinc-300"
                  >
                    <span>{r.flag}</span>
                    <span className="text-white font-semibold">{r.lookingGlassHost}</span>
                  </span>
                ))}
              </div>
            </div>

            <SparrowxLivePingProbe
              selectedRegion={region}
              onSelectRegion={setRegion}
            />
          </div>
        </section>

        {/* SECTION 7: GROUNDED HARDWARE & NETWORK ARCHITECTURE */}
        <section
          id="architecture"
          className="scroll-mt-20 py-16 sm:py-20 px-4 sm:px-6 max-w-7xl mx-auto"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-6 space-y-6">
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                KVM Hardware Virtualization &amp; Enterprise RAID/NVMe Storage
              </h2>
              <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
                Every instance on our Singapore and Sydney APAC infrastructure nodes includes full root SSH access, custom ISO mounting, always-on L3/L4 DDoS mitigation, and private WireGuard networking with zero inter-node overage traps.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-white font-semibold text-sm">
                    <Shield className="size-4 text-sky-400" aria-hidden="true" />
                    <span>Always-on L3/L4 DDoS shield</span>
                  </div>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Automated volumetric SYN, UDP, and reflection mitigation included on every VPS and VDS plan at no extra fee.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-white font-semibold text-sm">
                    <Terminal className="size-4 text-sky-400" aria-hidden="true" />
                    <span>Full root SSH &amp; custom ISO</span>
                  </div>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Deploy clean Ubuntu, Debian, Rocky, AlmaLinux, Windows Server, or boot your own custom ISO via browser console.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-white font-semibold text-sm">
                    <HardDrive className="size-4 text-sky-400" aria-hidden="true" />
                    <span>Enterprise RAID &amp; Gen4 NVMe</span>
                  </div>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Redundant enterprise NVMe/RAID arrays on Xeon Gold nodes and blazing Gen4 NVMe on Ryzen 9 9950X nodes.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-white font-semibold text-sm">
                    <Network className="size-4 text-sky-400" aria-hidden="true" />
                    <span>Honest port &amp; IP terms</span>
                  </div>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Up to 1 Gbps shared ports on VPS and priority 1 Gbps ports with 1 Dedicated IPv4 included on every VDS tier.
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-white/12 bg-[#0B0E15] p-6">
                <Floating3DVisual
                  src="/3d/vps-kvm-cubes.svg"
                  alt="3D floating KVM compute cluster interconnected via high-speed links"
                  accent="cyan"
                  size="lg"
                  priority="lazy"
                  width={512}
                  height={512}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Core Technologies & Protection Bar */}
        <SparrowxPoweredByTech service="infra" title="Powered & Protected by" />
      </main>

      <SparrowxFooter inPageAnchors={false} />
    </div>
  );
}
