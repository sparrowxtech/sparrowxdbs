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
  Terminal,
  X,
  Zap,
} from "lucide-react";
import {
  IntelXeonChipPinIcon,
  HardwarePinGridWatermark,
} from "@/components/ui/ProcessorChipPinIcons";
import { IntelXeonGoldPricingSection } from "@/components/infra/IntelXeonGoldPricingSection";
import { Real3DProcessorChip } from "@/components/ui/Real3DProcessorChip";
import { InfraPriceCard, type InfraPriceCardProps } from "@/components/infra/InfraPriceCard";
export { InfraPriceCard, type InfraPriceCardProps };
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { SparrowxFooter } from "@/components/SparrowxFooter";
import { SparrowxPoweredByTech } from "@/components/SparrowxPoweredByTech";
import { SparrowxCoinIcon, SparrowxCoinsMarketingBanner } from "@/components/SparrowxCoinVisuals";
import { SparrowxWalletPill } from "@/components/SparrowxWalletPill";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { useDashboardTheme } from "@/lib/dashboard-theme";
import { RowieSticker } from "@/components/SparrowxMascot";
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
import { buildMasterHref } from "@/lib/routing";
import { IAAS_ONLY_REVIEW_MODE } from "@/lib/compliance-mode";

type IsolationView = "vps" | "vds" | "all";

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
  specs: string[];
}> = [
  {
    id: "vps",
    title: "Cloud VPS",
    subtitle: "Fair-Share vCPU · Burst-Friendly Compute",
    summary: IAAS_ONLY_REVIEW_MODE
      ? "Fair-share KVM servers for sites, APIs, and Docker. Soft-cap bandwidth, zero overages."
      : "Fair-share KVM servers for sites, bots, Docker, and light game servers. Zero overages.",
    startingUsd: 4.8,
    startingInr: 420,
    specs: [
      "Fair-share burst-friendly vCPUs (Enterprise ECC Compute)",
      "Up to 1 Gbps shared port · 2 TB quota (10 Mbps soft cap)",
      `Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +₹${DEDICATED_IPV4_ADDON_INR} / $${DEDICATED_IPV4_ADDON_USD.toFixed(2)}/mo)`,
      "7-day first-order refund + free initial data migration",
    ],
  },
  {
    id: "vds",
    title: "Dedicated VDS",
    subtitle: "1:1 Pinned Physical Cores · Zero CPU Steal",
    summary:
      "Pinned physical cores and unshared RAM for databases, APIs, and high-tick servers.",
    startingUsd: 24,
    startingInr: 1999,
    specs: [
      "1:1 pinned physical cores (zero CPU steal, unshared RAM)",
      "Priority 1 Gbps port · 3–12 TB quota (10 Mbps soft cap)",
      "1 Dedicated IPv4 + /64 IPv6 included at no extra cost",
      "Mumbai, India (IN · BOM) direct low-latency routing",
    ],
  },
];

const TRANSPARENCY_FAQS = [
  {
    q: "What is the exact difference between Cloud VPS and Dedicated VDS?",
    a: IAAS_ONLY_REVIEW_MODE
      ? "Cloud VPS plans use fair-share vCPUs that burst cleanly for typical web, API, database, and container workloads. Dedicated VDS plans allocate 1:1 pinned physical CPU cores with zero CPU steal, unshared RAM, a priority 1 Gbps port, and 1 Dedicated IPv4 included — built for continuous 100% load."
      : "Cloud VPS plans use fair-share vCPUs that burst cleanly for typical web, bot, API, and light game workloads. Dedicated VDS plans allocate 1:1 pinned physical CPU cores with zero CPU steal, unshared RAM, a priority 1 Gbps port, and 1 Dedicated IPv4 included — built for continuous 100% load.",
  },
  {
    q: "What happens if I use 100% of my monthly bandwidth transfer quota?",
    a: "You will never receive a surprise overage invoice. Every plan lists its exact monthly transfer quota upfront (1 TB to 12 TB). If your server exceeds its monthly quota, its port speed softly throttles to 10 Mbps until the next billing cycle resets.",
  },
  {
    q: IAAS_ONLY_REVIEW_MODE
      ? "What hardware powers SparrowX Core Compute servers?"
      : "Why does SparrowX Cloud Infra run on Enterprise ECC Core Compute?",
    a: IAAS_ONLY_REVIEW_MODE
      ? "All Cloud VPS and Dedicated VDS plans run on enterprise ECC Core Compute with KVM virtualization and redundant NVMe/RAID storage — delivering 25–30% more ECC RAM per dollar for databases, Docker/Kubernetes stacks, web apps, and 24/7 production SaaS."
      : "All Cloud VPS and Dedicated VDS plans run on enterprise ECC Core Compute with KVM virtualization and redundant NVMe/RAID storage — delivering 25–30% more ECC RAM per dollar for game servers (SA-MP, Minecraft SMP, Terraria, Valheim, Palworld, FiveM dev servers), databases, Docker stacks, web apps, and 24/7 SaaS.",
  },
  {
    q: "How do IPv4, IPv6, and the Dedicated IPv4 add-on work?",
    a: "All Dedicated VDS plans include 1 Dedicated IPv4 plus a /64 IPv6 subnet. Cloud VPS plans include Dedicated IPv6 plus NAT IPv4 port forwarding by default to keep entry prices transparent — and you can attach a Dedicated IPv4 anytime in the configurator for ₹299 / $3.50 per month.",
  },
  {
    q: "Where are SparrowX Cloud Infra servers hosted?",
    a: "All Cloud VPS and Dedicated VDS instances deploy on our Mumbai, India (IN · BOM) infrastructure node with 1 Gbps uplinks, always-on L3/L4 DDoS protection, and transparent INR & USD pricing.",
  },
  {
    q: "How do the 7-day refund guarantee and free migration work?",
    a: "First-time VPS orders are backed by a 7-day no-questions refund window (excluding abuse or DDoS policy violations). We also assist with free initial data migration from your previous provider so you can switch without downtime risk.",
  },
] as const;

export function SparrowxInfraEngine() {
  const [isolation, setIsolation] = useState<IsolationView>("vps");
  const [region, setRegion] = useState<InfraRegionId>("in-mum");
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");
  const [catalogView, setCatalogView] = useState<"cards" | "table">("cards");
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { resolvedTheme } = useDashboardTheme(true);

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
    const targetRegion = plan.regions.includes(region) ? region : (plan.regions[0] ?? "in-mum");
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
    targetView: "cards" | "table" = "cards",
    scrollTargetId = "pricing-controls",
  ) => {
    setIsolation(targetIsolation);
    setCatalogView(targetIsolation === "all" ? "table" : targetView);
    setTimeout(() => {
      document.getElementById(scrollTargetId)?.scrollIntoView({ behavior: "smooth" });
    }, 60);
  };

  const activeRegionObj =
    INFRA_REGIONS.find((r) => r.id === region) ?? INFRA_REGIONS[0]!;

  const vpsCount = useMemo(
    () => INFRA_PLANS.filter((p) => p.category === "vps").length,
    [],
  );

  const vdsCount = useMemo(
    () => INFRA_PLANS.filter((p) => p.category === "vds").length,
    [],
  );

  const tablePlans = useMemo(() => {
    return INFRA_PLANS.filter((p) => {
      if (isolation !== "all" && p.category !== isolation) return false;
      return true;
    });
  }, [isolation]);

  const activeTierForCards: "vps" | "vds" = isolation === "vds" ? "vds" : "vps";
  const showXeonSection = catalogView === "cards" && isolation !== "all";

  return (
    <div
      className="spx-dash-root min-h-screen overflow-x-clip bg-black text-[#F4F6FA] flex flex-col selection:bg-sky-400 selection:text-black"
      data-dash-theme={resolvedTheme}
    >
      {/* Compact Single-Line Sticky Header */}
      <header
        className={`fixed top-0 inset-x-0 z-50 backdrop-blur-xl transition-colors duration-200 border-b ${
          scrolled
            ? "bg-black/95 border-white/10"
            : "bg-black/75 border-white/[0.08]"
        }`}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <a
            href="#top"
            className="flex items-center gap-2 sm:gap-2.5 min-w-0 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 rounded-sm"
          >
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX Cloud Infra"
              width={30}
              height={30}
              className="size-[28px] sm:size-[30px] object-contain shrink-0"
            />
            <span className="text-base sm:text-[17px] font-bold tracking-tight text-white">
              SparrowX
            </span>
            <span className="hidden min-[380px]:inline-flex rounded-md border border-white/[0.12] bg-white/[0.05] px-1.5 py-0.5 text-[11px] font-mono font-semibold uppercase tracking-wider text-sky-300 leading-none">
              Infra
            </span>
          </a>

          <nav
            aria-label="Cloud Infra Navigation"
            className="hidden md:flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#050505] p-1"
          >
            <a
              href="#processors"
              className="whitespace-nowrap px-3.5 py-1.5 text-[13px] font-medium text-zinc-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors duration-150"
            >
              Core Compute
            </a>
            <button
              type="button"
              onClick={() => jumpToPlans("vps", "cards")}
              className="whitespace-nowrap px-3.5 py-1.5 text-[13px] font-medium text-zinc-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors duration-150 cursor-pointer"
            >
              VPS Plans
            </button>
            <button
              type="button"
              onClick={() => jumpToPlans("vds", "cards")}
              className="whitespace-nowrap px-3.5 py-1.5 text-[13px] font-medium text-zinc-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors duration-150 cursor-pointer"
            >
              Dedicated VDS
            </button>
            <a
              href="#guarantees"
              className="whitespace-nowrap px-3.5 py-1.5 text-[13px] font-medium text-zinc-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors duration-150"
            >
              Transparency
            </a>
            <a
              href={buildMasterHref("/")}
              className="whitespace-nowrap px-3.5 py-1.5 text-[13px] font-medium text-zinc-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors duration-150"
            >
              Home
            </a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <SparrowxWalletPill className="hidden sm:inline-flex" compact />
            <DashboardThemeToggle compact />
            <a
              href="/infra/dashboard"
              className="min-h-[44px] md:min-h-[36px] whitespace-nowrap inline-flex items-center gap-1.5 rounded-lg border border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.1] hover:border-white/25 px-2.5 sm:px-3 py-1.5 text-xs sm:text-[13px] font-medium text-zinc-100 transition-colors duration-150"
            >
              <span>Dashboard</span>
              <ArrowUpRight className="size-3.5 text-zinc-400" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => jumpToPlans(activeTierForCards, "cards")}
              className="hidden lg:inline-flex min-h-[36px] whitespace-nowrap items-center gap-1.5 rounded-lg bg-white hover:bg-zinc-200 px-3.5 py-1.5 text-xs sm:text-[13px] font-semibold text-black transition-colors duration-150 cursor-pointer"
            >
              <span>Deploy server</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileMenuOpen}
              className="md:hidden size-11 rounded-lg border border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.1] grid place-items-center text-white cursor-pointer"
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
          <div className="md:hidden border-t border-white/[0.08] bg-black/95 backdrop-blur-xl px-4 py-3.5 space-y-1 text-sm">
            <a
              href="#processors"
              onClick={() => setMobileMenuOpen(false)}
              className="min-h-[44px] flex items-center rounded-lg px-3 py-2 text-zinc-200 hover:bg-white/[0.07] hover:text-white transition-colors"
            >
              Enterprise Core Compute
            </a>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                jumpToPlans("vps", "cards");
              }}
              className="min-h-[44px] w-full text-left flex items-center rounded-lg px-3 py-2 text-zinc-200 hover:bg-white/[0.07] hover:text-white font-medium transition-colors cursor-pointer"
            >
              Strategic VPS Plans ({vpsCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                jumpToPlans("vds", "cards");
              }}
              className="min-h-[44px] w-full text-left flex items-center rounded-lg px-3 py-2 text-zinc-200 hover:bg-white/[0.07] hover:text-white font-medium transition-colors cursor-pointer"
            >
              Dedicated VDS Plans ({vdsCount})
            </button>
            <a
              href="#guarantees"
              onClick={() => setMobileMenuOpen(false)}
              className="min-h-[44px] flex items-center rounded-lg px-3 py-2 text-zinc-200 hover:bg-white/[0.07] hover:text-white transition-colors"
            >
              Honest Resource Guarantees
            </a>
            <a
              href={buildMasterHref("/")}
              onClick={() => setMobileMenuOpen(false)}
              className="min-h-[44px] flex items-center rounded-lg px-3 py-2 text-zinc-200 hover:bg-white/[0.07] hover:text-white transition-colors"
            >
              Home
            </a>
            <div className="pt-2 mt-2 border-t border-white/[0.08] space-y-2">
              <div className="sm:hidden">
                <SparrowxWalletPill compact />
              </div>
              <a
                href="/infra/dashboard"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] flex items-center justify-between rounded-lg border border-white/[0.14] bg-white/[0.05] px-3 py-2 text-white font-medium hover:bg-white/[0.1] transition-colors"
              >
                <span>Cloud Dashboard</span>
                <ArrowUpRight className="size-4 text-zinc-400" aria-hidden="true" />
              </a>
            </div>
          </div>
        )}
      </header>

      <main id="top" className="flex-1">
        {/* HERO: Atmospheric Server-Rack Backdrop + Honest APAC Compute Positioning */}
        <section className="relative overflow-hidden min-h-[540px] sm:min-h-[600px] flex items-center pt-28 pb-16 sm:pt-32 sm:pb-20 border-b border-white/[0.08] bg-black">
          <img
            src="/images/infra-hero-racks.jpg?v=2"
            alt=""
            aria-hidden="true"
            fetchPriority="high"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-90 select-none"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "linear-gradient(90deg, #000000 0%, #000000 34%, rgba(0,0,0,0.45) 62%, rgba(0,0,0,0.08) 100%)",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(0,0,0,0.65) 0%, transparent 24%, transparent 72%, #000000 100%)",
            }}
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-black/50 lg:bg-transparent"
          />

          <div className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-center">
              {/* Left Column */}
              <div className="lg:col-span-8 space-y-6 text-left max-w-3xl min-w-0">
                <p className="font-mono text-[11px] font-medium tracking-[0.14em] text-zinc-400 uppercase">
                  Mumbai, India · KVM NVMe Compute
                </p>

                <h1 className="text-3xl sm:text-5xl lg:text-[3.5rem] font-extrabold tracking-tight text-white leading-[1.06] text-balance">
                  Affordable Indian Cloud to Power Your Ideas.
                </h1>

                <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-2xl">
                  Deploy fast, reliable KVM cloud servers on our{" "}
                  <strong className="text-white">Mumbai, India (IN · BOM) infrastructure node</strong> — with enterprise RAID/NVMe storage, clear VPS vs. VDS resource boundaries, and zero surprise overage fees.
                </p>

                {/* CTA Row */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => jumpToPlans("vps", "cards")}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-white hover:bg-zinc-200 text-black font-bold px-6 py-3 text-sm transition-colors cursor-pointer"
                  >
                    <span>Explore {INFRA_PLANS.length} India Plans</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                  <a
                    href="#processors"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-white/15 bg-black/60 backdrop-blur-sm hover:bg-white/[0.08] text-white font-semibold px-5 py-3 text-sm transition-colors"
                  >
                    <span>Explore Core Compute</span>
                  </a>
                </div>

                {/* Refined 3-Column Hardware Spec Strip */}
                <div className="max-w-xl grid grid-cols-1 min-[420px]:grid-cols-3 gap-3 sm:gap-4 pt-6 mt-2 border-t border-white/[0.1]">
                  <div>
                    <div className="font-mono text-base sm:text-lg font-bold text-white tracking-tight">
                      High-Speed
                    </div>
                    <div className="mt-0.5 text-[11px] sm:text-xs text-zinc-400">
                      Dedicated Compute Power
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-base sm:text-lg font-bold text-white tracking-tight">
                      KVM + NVMe
                    </div>
                    <div className="mt-0.5 text-[11px] sm:text-xs text-zinc-400">
                      Enterprise RAID Storage
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-base sm:text-lg font-bold text-white tracking-tight">
                      IN · BOM
                    </div>
                    <div className="mt-0.5 text-[11px] sm:text-xs text-zinc-400">
                      Mumbai, India Node
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Interactive 3D Core Compute Node */}
              <div className="lg:col-span-4 flex flex-col items-center lg:items-end justify-center">
                <div className="w-full max-w-[260px] sm:max-w-[300px] lg:max-w-[340px]">
                  <Real3DProcessorChip
                    variant="xeon"
                    alt="Interactive 3D Core Compute Node"
                    size="lg"
                  />
                </div>
                <p className="mt-2 font-mono text-[11px] tracking-[0.14em] uppercase text-zinc-400 text-center lg:text-right">
                  Core Compute ECC · Drag or Hover
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: ENTERPRISE CORE COMPUTE ARCHITECTURE (INTEL XEON GOLD) */}
        <section
          id="processors"
          className="scroll-mt-20 py-14 sm:py-20 px-4 sm:px-6 max-w-7xl mx-auto border-b border-white/10"
        >
          <div className="max-w-3xl space-y-2.5">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.22em] text-sky-400">
              Enterprise Compute
            </p>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
              Enterprise ECC Core Compute.
            </h2>
            <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
              Predictable enterprise silicon engineered for 24/7 uptime — hosted on our{" "}
              <strong className="text-zinc-200">Mumbai, India (IN · BOM)</strong> infrastructure node with transparent INR &amp; USD pricing.
            </p>
          </div>

          <div className="mt-8">
            {/* Core Compute Series */}
            <article className="group relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#050505] hover:border-white/20 transition-colors p-5 sm:p-8 flex flex-col justify-between gap-6 min-w-0">
              <HardwarePinGridWatermark accent="blue" />
              <div className="relative z-10 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 sm:gap-3.5 min-w-0">
                    <IntelXeonChipPinIcon className="size-12 sm:size-16 shrink-0" />
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-sky-400">
                        Enterprise ECC Compute
                      </p>
                      <h3 className="mt-1 text-xl sm:text-2xl font-extrabold text-white">
                        Core Compute Series
                      </h3>
                    </div>
                  </div>
                </div>

                <p className="text-sm text-zinc-300 leading-relaxed max-w-3xl">
                  {IAAS_ONLY_REVIEW_MODE ? (
                    <>
                      Best value per GB of RAM for <strong className="text-white">databases, Docker &amp; Kubernetes stacks, web apps</strong>, and <strong className="text-white">24/7 production Infrastructure as a Service (IaaS) workloads</strong>.
                    </>
                  ) : (
                    <>
                      Best value per GB of RAM for <strong className="text-white">high-memory game servers</strong> (SA-MP, Minecraft SMP, Terraria, Valheim, Palworld, multi-server hubs) plus <strong className="text-white">databases, Docker stacks, web apps, and 24/7 business workloads</strong>.
                    </>
                  )}
                </p>

                <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs text-zinc-300 pt-3 border-t border-white/10">
                  <li className="flex items-center gap-2">
                    <Check className="size-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span>
                      {IAAS_ONLY_REVIEW_MODE
                        ? "25–30% lower cost per GB of ECC RAM"
                        : "25–30% lower cost for RAM-heavy games"}
                    </span>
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
                    <span>Instant automated VPS &amp; 1:1 VDS deploy</span>
                  </li>
                </ul>
              </div>

              <div className="relative z-10 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
                <div className="tabular-nums flex flex-wrap items-center gap-6 text-xs text-zinc-400">
                  <span>
                    VPS from{" "}
                    <strong className="text-white text-base">
                      {currency === "INR" ? "₹420" : "$4.80"}
                    </strong>{" "}
                    <span className="text-sky-300">
                      / {currency === "INR" ? "$4.80" : "₹420"}
                    </span>
                  </span>
                  <span>
                    VDS from{" "}
                    <strong className="text-white text-base">
                      {currency === "INR" ? "₹1,999" : "$24"}
                    </strong>{" "}
                    <span className="text-sky-300">
                      / {currency === "INR" ? "$24" : "₹1,999"}
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => jumpToPlans("vps", "cards", "xeon-gold-plans")}
                    className="inline-flex min-h-[44px] flex-1 sm:flex-initial justify-center items-center gap-2 rounded-xl bg-[#0071C5] hover:bg-[#0284C7] px-4 py-2 text-xs sm:text-sm font-bold text-white transition-colors cursor-pointer"
                  >
                    <span>View Cloud VPS Plans</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToPlans("vds", "cards", "xeon-gold-plans")}
                    className="inline-flex min-h-[44px] flex-1 sm:flex-initial justify-center items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-4 py-2 text-xs sm:text-sm font-bold text-white transition-colors cursor-pointer"
                  >
                    <span>View Dedicated VDS</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                </div>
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
              CPU sharing, port speeds, transfer caps, and IP terms stated upfront.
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
                  onClick={() => jumpToPlans(card.id, "cards")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      jumpToPlans(card.id, "cards");
                    }
                  }}
                  className={`group rounded-2xl border p-6 flex flex-col justify-between gap-6 transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    isSelected
                      ? "border-sky-400 bg-[#0A0A0A] "
                      : "border-white/12 bg-[#080808] hover:border-white/30"
                  }`}
                >
                  <div className="space-y-2">
                    <h3 className="text-2xl font-extrabold text-white">{card.title}</h3>
                    <p className="text-xs font-mono font-semibold text-sky-300">
                      {card.subtitle}
                    </p>
                    <p className="text-sm text-zinc-400 leading-relaxed">{card.summary}</p>
                  </div>

                  <ul className="space-y-2 text-xs sm:text-sm text-zinc-300 pt-4 border-t border-white/10">
                    {card.specs.map((spec) => (
                      <li key={spec} className="flex items-start gap-2.5">
                        <Check className="size-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{spec}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="pt-4 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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
                      className={`inline-flex min-h-[44px] w-full sm:w-auto justify-center items-center gap-1.5 rounded-xl border px-4 py-2 text-xs sm:text-sm font-bold transition-colors ${
                        isSelected
                          ? "border-sky-400 bg-sky-400 text-black"
                          : "border-white/20 bg-white/5 group-hover:bg-white group-hover:text-black text-white"
                      }`}
                    >
                      <span>
                        {isSelected
                          ? `Viewing ${card.id === "vps" ? vpsCount : vdsCount} ${card.id.toUpperCase()} Plans`
                          : `View ${card.id === "vps" ? vpsCount : vdsCount} ${card.id.toUpperCase()} Plans`}
                      </span>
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
            className="mt-10 scroll-mt-24 rounded-2xl border border-white/12 bg-[#050505] p-4 sm:p-5 backdrop-blur-xl space-y-4"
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
                    {
                      id: "vps",
                      label: `Cloud VPS (${INFRA_PLANS.filter((p) => p.category === "vps").length} Plans)`,
                    },
                    {
                      id: "vds",
                      label: `Dedicated VDS (${INFRA_PLANS.filter((p) => p.category === "vds").length} Plans)`,
                    },
                    {
                      id: "all",
                      label: `Compare All ${INFRA_PLANS.length} Plans`,
                    },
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
                    className={`spx-infra-tab min-h-[44px] flex-1 sm:flex-initial justify-center rounded-xl px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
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
              <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
                <div
                  role="radiogroup"
                  aria-label="Billing cycle"
                  className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto rounded-xl border border-white/15 bg-[#080808] p-1 gap-1 sm:gap-0"
                >
                  {BILLING_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={billingCycle === opt.id}
                      onClick={() => setBillingCycle(opt.id)}
                      className={`min-h-[44px] sm:min-h-[38px] inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 rounded-lg px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer ${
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
                  className="inline-flex flex-1 sm:flex-initial rounded-xl border border-white/15 bg-[#080808] p-1"
                >
                  {(["INR", "USD"] as const).map((cur) => (
                    <button
                      key={cur}
                      type="button"
                      role="radio"
                      aria-checked={currency === cur}
                      onClick={() => setCurrency(cur)}
                      className={`min-h-[44px] sm:min-h-[38px] flex-1 sm:flex-initial rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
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
                    className="inline-flex rounded-xl border border-white/15 bg-[#080808] p-1"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={catalogView === "cards"}
                      onClick={() => setCatalogView("cards")}
                      className={`min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] grid place-items-center rounded-lg p-1.5 transition-colors cursor-pointer ${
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
                      className={`min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] grid place-items-center rounded-lg p-1.5 transition-colors cursor-pointer ${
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

            {/* India Location Bar */}
            <div className="pt-3 border-t border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                  India Node:
                </span>
                {INFRA_REGIONS.map((r) => {
                  const active = region === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setRegion(r.id)}
                      className={`min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-2 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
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
                <span className="font-mono text-[11px] text-zinc-400">
                  IN · BOM · KVM NVMe Compute
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: INTEL XEON GOLD CARDS (PRESERVES 3D FLOATING XEON CHIP + CHIP PIN ICONS) */}
        {showXeonSection && (
          <IntelXeonGoldPricingSection
            currency={currency}
            billingCycle={billingCycle}
            selectedRegion={region}
            forcedTier={activeTierForCards}
            onConfigurePlan={openConfigurator}
          />
        )}

        {/* SECTION 4C: ACCESSIBLE RESPONSIVE COMPARISON TABLE (ALL PLANS OR FILTERED) */}
        {(catalogView === "table" || isolation === "all") && (
          <section
            id="compare"
            aria-labelledby="compare-heading"
            className="scroll-mt-24 border-t border-white/10 bg-black py-14 sm:py-16 px-4 sm:px-6"
          >
            <div className="max-w-7xl mx-auto space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-sky-400">
                    Complete Transparent Price Sheet
                  </p>
                  <h2 id="compare-heading" className="mt-1 text-2xl sm:text-3xl font-extrabold text-white">
                    {isolation === "all"
                      ? `All ${INFRA_PLANS.length} India VPS & VDS Plans`
                      : isolation === "vds"
                        ? "Dedicated VDS Price List (1:1 Pinned Cores)"
                        : "Strategic VPS Price List (Fair-Share vCPU)"}
                  </h2>
                  <p className="mt-1 text-sm text-zinc-400">
                    {activeRegionObj.flag} {activeRegionObj.name} ({activeRegionObj.code}) · USD &amp; INR · 10 Mbps soft cap after quota.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsolation(activeTierForCards);
                    setCatalogView("cards");
                  }}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-4 py-2 text-xs font-semibold text-white cursor-pointer self-start sm:self-auto"
                >
                  <LayoutGrid className="size-4" aria-hidden="true" />
                  <span>Switch to 3D Hardware Cards</span>
                </button>
              </div>

              <div
                tabIndex={0}
                role="region"
                aria-labelledby={tableCaptionId}
                className="spx-infra-table-wrap rounded-2xl border border-white/12 bg-[#080808] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                <table className="spx-infra-table text-left text-sm">
                  <caption id={tableCaptionId} className="sr-only">
                    SparrowX Cloud Infra VPS and VDS price list in Mumbai, India
                  </caption>
                  <thead className="bg-[#0A0A0A] text-zinc-300 border-b border-white/10">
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
                            <span className="inline-flex items-center rounded-md border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300">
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
                          <td className="px-4 py-3.5 align-middle text-xs text-zinc-300 max-w-full sm:max-w-[230px] text-right sm:text-left">
                            {plan.bestFor}
                          </td>
                          <td className="px-4 py-3.5 align-middle text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openConfigurator(plan)}
                              className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-3.5 py-2 text-xs font-bold text-black transition-colors cursor-pointer"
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

        {/* SPARROWX COINS BANNER WITH ZERO-SPACE ROWIE STICKER */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-8">
          <div className="relative">
            <RowieSticker
              pose="analyzing"
              size="lg"
              tilt="right"
              prompt="Help me size a Cloud Infra VPS or pay with SparrowX Coins"
              title="Ask Rowie about Cloud Infra & Coins"
              className="-top-9 right-5 hidden sm:block"
            />
            <SparrowxCoinsMarketingBanner
              variant="compact"
              ctaLabel="Configure & Pay with Coins"
              ctaHref="/infra/configure"
            />
          </div>
        </section>

        {/* SECTION 5: THREE HIGH-TRUST LAUNCH CONVERSION GUARANTEES + TRANSPARENCY FAQ */}
        <section
          id="guarantees"
          className="scroll-mt-20 border-t border-white/10 py-16 sm:py-20 px-4 sm:px-6 max-w-7xl mx-auto"
        >
          <div className="max-w-3xl space-y-2.5">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.22em] text-emerald-400">
              Terms
            </p>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
              Transparent Resource &amp; Billing Terms
            </h2>
            <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
              Clear specs and flat billing from day one—no surprise fees.
            </p>
          </div>

          {/* 3 High-Trust Launch Tactics */}
          <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-6 space-y-3">
              <div className="size-10 rounded-lg border border-white/[0.08] bg-[#0A0A0A] grid place-items-center text-emerald-400">
                <RefreshCw className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-lg font-bold text-white">
                7-Day Refund + Free Migration
              </h3>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Try SparrowX risk-free with a <strong className="text-zinc-200">7-day no-questions refund</strong> on first-time VPS orders (excluding abuse/DDoS events) plus complimentary initial data transfer from your previous host.
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-6 space-y-3">
              <div className="size-10 rounded-lg border border-white/[0.08] bg-[#0A0A0A] grid place-items-center text-sky-400">
                <Network className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-lg font-bold text-white">
                Soft-Cap Bandwidth (No Overage Bills)
              </h3>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Exact monthly quotas (1 TB–12 TB) are stated clearly upfront. After quota exhaustion, your port softly throttles to <strong className="text-zinc-200">10 Mbps</strong> — never unexpected per-GB overage invoices.
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-6 space-y-3">
              <div className="size-10 rounded-lg border border-white/[0.08] bg-[#0A0A0A] grid place-items-center text-amber-400">
                <Zap className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-lg font-bold text-white">
                15% Quarterly / 20% Annual Savings
              </h3>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Lock in predictable India infrastructure pricing with <strong className="text-zinc-200">15% off quarterly</strong> and <strong className="text-zinc-200">20% off annual</strong> billing on our Mumbai, India (IN · BOM) node.
              </p>
            </div>
          </div>

          {/* Flat, always-visible terms grid (no collapsed accordions) */}
          <div
            aria-labelledby={faqHeadingId}
            className="mt-10 rounded-2xl border border-white/10 bg-[#050505] p-6 sm:p-8"
          >
            <h3 id={faqHeadingId} className="text-xl font-bold text-white mb-5">
              Honest Resource &amp; Billing Terms
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {TRANSPARENCY_FAQS.map((item) => (
                <div key={item.q} className="border-t border-white/10 pt-4">
                  <h4 className="text-sm sm:text-base font-semibold text-white">
                    {item.q}
                  </h4>
                  <p className="mt-1.5 text-sm text-zinc-400 leading-relaxed">
                    {item.a}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 6: GROUNDED HARDWARE & NETWORK ARCHITECTURE */}
        <section
          id="architecture"
          className="scroll-mt-20 py-16 sm:py-20 px-4 sm:px-6 max-w-7xl mx-auto"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-12 space-y-6">
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                KVM Hardware Virtualization &amp; Enterprise RAID/NVMe Storage
              </h2>
              <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
                Root SSH, custom ISOs, always-on L3/L4 DDoS shield, and private networking included.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-white font-semibold text-sm">
                    <Shield className="size-4 text-sky-400" aria-hidden="true" />
                    <span>Always-on L3/L4 DDoS shield</span>
                  </div>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Volumetric SYN, UDP, and reflection mitigation included free on every plan.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-white font-semibold text-sm">
                    <Terminal className="size-4 text-sky-400" aria-hidden="true" />
                    <span>Full root SSH &amp; custom ISO</span>
                  </div>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Ubuntu, Debian, Rocky, AlmaLinux, Windows Server, or your own ISO.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-white font-semibold text-sm">
                    <HardDrive className="size-4 text-sky-400" aria-hidden="true" />
                    <span>Enterprise RAID &amp; NVMe Storage</span>
                  </div>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Redundant enterprise NVMe and RAID storage arrays across all Core Compute VPS and Dedicated VDS nodes.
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
          </div>
        </section>

        {/* Core Technologies & Protection Bar */}
        <SparrowxPoweredByTech service="infra" title="Powered & Protected by" />
      </main>

      <SparrowxFooter service="infra" inPageAnchors={false} />
    </div>
  );
}
