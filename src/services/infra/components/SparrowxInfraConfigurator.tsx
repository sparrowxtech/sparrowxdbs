import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  Globe2,
  HardDrive,
  KeyRound,
  MemoryStick,
  Network,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { WhatsAppLogo } from "@/services/support/components/WhatsAppPlansToaster";
import { PurchasePolicyNotice } from "@/services/billing/components/PurchasePolicyNotice";
import { IntelXeonChipPinIcon } from "@/components/ui/ProcessorChipPinIcons";
import { RegionCountryFlag } from "@/components/ui/RegionCountryFlag";
import {
  SiAlmalinux,
  SiAlpinelinux,
  SiArchlinux,
  SiCentos,
  SiDebian,
  SiDocker,
  SiFedora,
  SiFreebsd,
  SiGentoo,
  SiKalilinux,
  SiLinux,
  SiOpensuse,
  SiProxmox,
  SiRockylinux,
  SiUbuntu,
} from "react-icons/si";
import { FaWindows } from "react-icons/fa";
import {
  computePlanPrice,
  DEDICATED_IPV4_ADDON_INR,
  DEDICATED_IPV4_ADDON_USD,
  INFRA_OS_IMAGES,
  INFRA_PLANS,
  INFRA_REGIONS,
  parsePlanHardwareSpecs,
  type BillingCycle,
  type InfraOsIconKey,
  type InfraOsImage,
  type InfraRegionId,
  type InfraServerPlan,
} from "@/services/infra/lib/infra-plans";
import { UpiAutoPayModal } from "@/services/billing/components/UpiAutoPayModal";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { SparrowxWalletPill } from "@/services/billing/components/SparrowxWalletPill";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/services/support/lib/whatsapp-support";
import { DiscordLogo } from "@/services/support/components/SupportChannelButtons";

export interface SparrowxInfraConfiguratorProps {
  initialPlanId?: string | undefined;
  initialRegion?: InfraRegionId | undefined;
  initialCycle?: BillingCycle | undefined;
  initialCurrency?: "INR" | "USD" | undefined;
}

const OS_ICON_MAP: Record<
  InfraOsIconKey,
  React.ComponentType<{ className?: string; style?: React.CSSProperties }>
> = {
  ubuntu: SiUbuntu,
  debian: SiDebian,
  almalinux: SiAlmalinux,
  rockylinux: SiRockylinux,
  oraclelinux: SiLinux,
  opensuse: SiOpensuse,
  gentoo: SiGentoo,
  fedora: SiFedora,
  centos: SiCentos,
  archlinux: SiArchlinux,
  alpinelinux: SiAlpinelinux,
  kalilinux: SiKalilinux,
  freebsd: SiFreebsd,
  windows: FaWindows,
  proxmox: SiProxmox,
  docker: SiDocker,
};

function OsBrandIcon({
  iconKey,
  color,
  className = "size-6",
}: {
  iconKey: InfraOsIconKey;
  color: string;
  className?: string;
}) {
  const Icon = OS_ICON_MAP[iconKey] ?? SiUbuntu;
  return <Icon className={className} style={{ color }} aria-hidden="true" />;
}

type PlanFilterTab = "all" | "vps" | "vds";

const DEFAULT_OS_AVAILABILITY: Record<string, boolean> = Object.fromEntries(
  INFRA_OS_IMAGES.map((os) => [os.id, os.family !== "Windows"]),
);

const DEFAULT_AVAILABLE_OS_ID =
  INFRA_OS_IMAGES.find((os) => os.family !== "Windows")?.id ?? "ubuntu-24-04";

export function SparrowxInfraConfigurator({
  initialPlanId,
  initialRegion,
  initialCycle = "monthly",
  initialCurrency = "INR",
}: SparrowxInfraConfiguratorProps) {
  const defaultPlan: InfraServerPlan =
    INFRA_PLANS.find((p) => p.id === initialPlanId) ?? INFRA_PLANS[1] ?? INFRA_PLANS[0]!;

  const [planFilter, setPlanFilter] = useState<PlanFilterTab>("all");
  const [selectedPlanId, setSelectedPlanId] = useState<string>(defaultPlan.id);
  const [region, setRegion] = useState<InfraRegionId>(
    initialRegion && defaultPlan.regions.includes(initialRegion)
      ? initialRegion
      : (defaultPlan.regions[0] ?? "in-mum"),
  );
  const [osFamilyFilter, setOsFamilyFilter] = useState<"all" | InfraOsImage["family"]>("all");
  const [selectedOsId, setSelectedOsId] = useState<string>(DEFAULT_AVAILABLE_OS_ID);
  const [osAvailability, setOsAvailability] = useState<Record<string, boolean>>(DEFAULT_OS_AVAILABILITY);
  const [detectedOsImages, setDetectedOsImages] = useState<InfraOsImage[]>([]);
  const [osCheckError, setOsCheckError] = useState<string>("");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(initialCycle);
  const [currency, setCurrency] = useState<"INR" | "USD">(initialCurrency);
  const [extraIpv4, setExtraIpv4] = useState<number>(0);
  const [enableWireguardMesh, setEnableWireguardMesh] = useState<boolean>(true);
  const [enableNightlyBackup, setEnableNightlyBackup] = useState<boolean>(false);
  const [hostnameInput, setHostnameInput] = useState<string>(`${defaultPlan.id}.sparrowx.local`);
  const [sshPublicKey, setSshPublicKey] = useState<string>("");
  const [contactEmail, setContactEmail] = useState<string>("");
  const [customNotes, setCustomNotes] = useState<string>("");
  const [showUpiCheckout, setShowUpiCheckout] = useState<boolean>(false);
  const [orderError, setOrderError] = useState<string>("");
  const { resolvedTheme } = useDashboardTheme(true);

  useEffect(() => {
    let active = true;
    void fetch("/api/infra/os-options", { headers: { Accept: "application/json" } })
      .then(async (response) => {
        const payload = (await response.json()) as {
          ok?: boolean;
          osOptions?: Array<{ id: string; available: boolean }>;
          detectedOs?: InfraOsImage[];
          error?: string;
        };
        if (!response.ok || !payload.ok || !Array.isArray(payload.osOptions)) {
          throw new Error(payload.error || "Could not check installed operating systems.");
        }
        if (!active) return;
        const availability = Object.fromEntries(payload.osOptions.map((item) => [item.id, item.available]));
        const firstAvailable = payload.osOptions.find((item) => item.available);
        if (firstAvailable) {
          setOsAvailability(availability);
          setDetectedOsImages(Array.isArray(payload.detectedOs) ? payload.detectedOs : []);
          setSelectedOsId((current) => (availability[current] ? current : firstAvailable.id));
        } else {
          setOsAvailability(DEFAULT_OS_AVAILABILITY);
          setDetectedOsImages([]);
          setSelectedOsId((current) =>
            DEFAULT_OS_AVAILABILITY[current] ? current : DEFAULT_AVAILABLE_OS_ID,
          );
        }
        setOsCheckError("");
      })
      .catch(() => {
        if (!active) return;
        setOsAvailability(DEFAULT_OS_AVAILABILITY);
        setSelectedOsId((current) =>
          DEFAULT_OS_AVAILABILITY[current] ? current : DEFAULT_AVAILABLE_OS_ID,
        );
        setOsCheckError("");
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedPlan = useMemo(
    () => INFRA_PLANS.find((p) => p.id === selectedPlanId) ?? INFRA_PLANS[0]!,
    [selectedPlanId],
  );

  const selectedOs = useMemo(
    () => [...INFRA_OS_IMAGES, ...detectedOsImages].find((o) => o.id === selectedOsId) ?? INFRA_OS_IMAGES[0]!,
    [detectedOsImages, selectedOsId],
  );

  const selectedRegionObj = useMemo(
    () => INFRA_REGIONS.find((r) => r.id === region) ?? INFRA_REGIONS[0]!,
    [region],
  );

  const visiblePlans = useMemo(() => {
    if (planFilter === "all") return INFRA_PLANS;
    return INFRA_PLANS.filter((p) => p.category === planFilter);
  }, [planFilter]);

  const visibleOsImages = useMemo(() => {
    const osImages = [...INFRA_OS_IMAGES, ...detectedOsImages];
    return osFamilyFilter === "all" ? osImages : osImages.filter((os) => os.family === osFamilyFilter);
  }, [detectedOsImages, osFamilyFilter]);

  const addonMonthlyUsd =
    selectedOs.monthlyAddonUsd +
    extraIpv4 * DEDICATED_IPV4_ADDON_USD +
    (enableNightlyBackup ? 8 : 0);

  const addonMonthlyInr =
    selectedOs.monthlyAddonInr +
    extraIpv4 * DEDICATED_IPV4_ADDON_INR +
    (enableNightlyBackup ? 679 : 0);

  const usdPricing = useMemo(
    () => computePlanPrice(selectedPlan, "USD", billingCycle, addonMonthlyUsd, addonMonthlyInr),
    [selectedPlan, billingCycle, addonMonthlyUsd, addonMonthlyInr],
  );

  const inrPricing = useMemo(
    () => computePlanPrice(selectedPlan, "INR", billingCycle, addonMonthlyUsd, addonMonthlyInr),
    [selectedPlan, billingCycle, addonMonthlyUsd, addonMonthlyInr],
  );

  const pricing = currency === "USD" ? usdPricing : inrPricing;
  const secondaryPricing = currency === "USD" ? inrPricing : usdPricing;

  const handleSelectPlan = (plan: InfraServerPlan) => {
    setSelectedPlanId(plan.id);
    if (!plan.regions.includes(region)) {
      setRegion(plan.regions[0] ?? "in-mum");
    }
    setHostnameInput(`${plan.id}.sparrowx.local`);
  };

  const customPlanWhatsAppUrl = buildWhatsAppSupportUrl(
    [
      `Hi SparrowX Infra Team! I'd like a Custom India Server Quote.`,
      `Base reference: ${selectedPlan.name} (${selectedPlan.cpuModel})`,
      `Preferred OS: ${selectedOs.label} ${selectedOs.version}`,
      `India Node: ${selectedRegionObj.name} (${selectedRegionObj.code})`,
      customNotes.trim()
        ? `Custom requirements: ${customNotes.trim()}`
        : "Custom requirements: Please help me size CPU/RAM/NVMe & transfer quota.",
    ].join("\n"),
  );

  const directOrderWhatsAppUrl = buildWhatsAppSupportUrl(
    [
      `Hi SparrowX Infra Team! I want to deploy this server:`,
      `• Plan: ${selectedPlan.name} (${selectedPlan.cpuModel} · ${selectedPlan.coresThreads}, ${selectedPlan.ram}, ${selectedPlan.storage}, ${selectedPlan.transferLabel})`,
      `• India Node: ${selectedRegionObj.name} (${selectedRegionObj.code})`,
      `• OS: ${selectedOs.label} ${selectedOs.version}`,
      `• Billing: ${billingCycle} (${usdPricing.formattedTotal} / ${inrPricing.formattedTotal})`,
      `• Hostname: ${hostnameInput || `${selectedPlan.id}.sparrowx.local`}`,
      extraIpv4 > 0
        ? `• ${selectedPlan.dedicatedIpv4Included ? "Extra Dedicated IPv4" : "Dedicated IPv4 Add-on"}: +${extraIpv4}`
        : `• IP Allocation: ${selectedPlan.dedicatedIpv4Included ? "1 Dedicated IPv4 + /64 IPv6" : "Dedicated IPv6 + NAT IPv4"}`,
      enableNightlyBackup ? `• Off-Node Nightly Backups: Enabled` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );

  const handleOpenCheckout = () => {
    if (osAvailability?.[selectedOs.id] !== true) {
      setOrderError("This operating system has no matching Cloud Platform image available, so checkout is disabled.");
      return;
    }
    if (!contactEmail.trim() || !contactEmail.includes("@")) {
      setOrderError("Enter a valid email address so we can deliver your server IP & SSH credentials.");
      return;
    }
    setOrderError("");
    setShowUpiCheckout(true);
  };

  return (
    <div
      className="spx-dash-root min-h-screen overflow-x-clip bg-black text-[#F4F6FA] flex flex-col selection:bg-sky-400 selection:text-black pb-24 lg:pb-0"
      data-dash-theme={resolvedTheme}
    >
      {/* Top Sticky Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-black/95 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <a
              href="/infra"
              className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#050505] hover:bg-white/[0.06] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-zinc-200 hover:text-white transition-colors shrink-0"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span className="hidden min-[380px]:inline">All {INFRA_PLANS.length} Plans</span>
              <span className="min-[380px]:hidden">Plans</span>
            </a>
            <div className="hidden md:flex items-center gap-2 min-w-0">
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Infra"
                width={26}
                height={26}
                className="size-6.5 object-contain shrink-0"
              />
              <span className="font-bold text-sm tracking-tight text-white truncate">
                SparrowX <span className="text-sky-400">India Server Configurator</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <SparrowxWalletPill className="hidden sm:inline-flex" compact />
            <DashboardThemeToggle compact />
            <div className="inline-flex rounded-lg border border-white/10 bg-[#050505] p-0.5 text-xs font-mono">
              {(["INR", "USD"] as const).map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setCurrency(cur)}
                  className={`min-h-[40px] sm:min-h-[32px] px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                    currency === cur
                      ? "bg-white text-black font-bold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {cur === "USD" ? "$ USD" : "₹ INR"}
                </button>
              ))}
            </div>

            <a
              href={DISCORD_SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden md:inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#050505] hover:border-white/25 hover:bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:text-white transition-colors"
            >
              <DiscordLogo className="size-4 text-[#8B95FF]" />
              <span>Discord Support</span>
            </a>

            <a
              href={customPlanWhatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden lg:inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#050505] hover:border-emerald-500/40 hover:bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors"
            >
              <WhatsAppLogo className="size-4 text-[#25D366]" />
              <span>Custom Quote · WhatsApp</span>
            </a>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10">
        <div className="mb-8 space-y-2">
          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            Configure {selectedPlan.name}
          </h1>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* LEFT 8 COLUMNS */}
          <div className="lg:col-span-8 space-y-8">
            {/* STEP 1: PLAN SELECTOR */}
            <section className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-sky-400/15 border border-sky-400/30 font-mono text-xs font-bold text-sky-300">
                    1
                  </span>
                  <h2 className="text-base sm:text-lg font-bold text-white">
                    Select Plan
                  </h2>
                </div>

                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      { id: "all", label: `All (${INFRA_PLANS.length})` },
                      {
                        id: "vps",
                        label: `VPS (${INFRA_PLANS.filter((p) => p.category === "vps").length})`,
                      },
                      {
                        id: "vds",
                        label: `VDS (${INFRA_PLANS.filter((p) => p.category === "vds").length})`,
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPlanFilter(tab.id)}
                      className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-3 py-1.5 font-medium transition-colors cursor-pointer ${
                        planFilter === tab.id
                          ? "bg-white text-black font-semibold"
                          : "border border-white/10 bg-white/[0.03] text-zinc-300 hover:text-white"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {visiblePlans.map((plan) => {
                  const active = plan.id === selectedPlan.id;
                  const pUsd = computePlanPrice(plan, "USD", billingCycle, 0, 0);
                  const pInr = computePlanPrice(plan, "INR", billingCycle, 0, 0);
                  const primaryPrice = currency === "USD" ? pUsd : pInr;
                  const secondaryPrice = currency === "USD" ? pInr : pUsd;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectPlan(plan)}
                      className={`group relative flex h-full min-w-0 flex-col overflow-hidden rounded-xl border text-left transition-all duration-150 cursor-pointer ${
                        active
                          ? "border-sky-400 bg-sky-500/[0.06] ring-1 ring-sky-400/40"
                          : "border-white/[0.09] bg-[#0A0A0A] hover:border-white/25 hover:bg-white/[0.02]"
                      }`}
                    >
                      <div
                        className={`h-1 w-full transition-colors ${
                          active
                            ? "bg-sky-400"
                            : "bg-white/[0.06] group-hover:bg-sky-400/40"
                        }`}
                        aria-hidden="true"
                      />

                      <div className="flex flex-1 flex-col p-4">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-sky-400">
                            {plan.isVds ? "CORE VDS" : "CORE VPS"}
                          </span>
                          <span
                            className={`grid size-5 shrink-0 place-items-center rounded-full transition-colors ${
                              active
                                ? "bg-sky-400 text-black"
                                : "border border-white/20 bg-transparent group-hover:border-sky-400/60"
                            }`}
                            aria-hidden="true"
                          >
                            {active ? <Check className="size-3 stroke-[3]" /> : null}
                          </span>
                        </div>

                        <div className="mt-3 flex items-start justify-between gap-2.5">
                          <div className="min-w-0">
                            <span className="block text-base font-bold tracking-tight text-white truncate">
                              {plan.name}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-zinc-400 truncate">
                              {plan.cpuAllocation}
                            </span>
                          </div>
                          <IntelXeonChipPinIcon className="size-8 shrink-0" />
                        </div>

                        <div className="mt-3.5 border-t border-white/[0.07] pt-3 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-zinc-400 shrink-0">
                              <Cpu className="size-3.5 text-zinc-500" aria-hidden="true" />
                              <span>{plan.isVds ? "Dedicated" : "vCPU"}</span>
                            </span>
                            <span className="font-mono font-semibold text-zinc-100 tabular-nums truncate">
                              {plan.coresThreads}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-zinc-400 shrink-0">
                              <MemoryStick className="size-3.5 text-zinc-500" aria-hidden="true" />
                              <span>Memory</span>
                            </span>
                            <span className="font-mono font-semibold text-zinc-100 tabular-nums truncate">
                              {plan.ram.replace(" (Unshared)", "")}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-zinc-400 shrink-0">
                              <HardDrive className="size-3.5 text-zinc-500" aria-hidden="true" />
                              <span>Storage</span>
                            </span>
                            <span className="font-mono font-semibold text-zinc-100 tabular-nums truncate">
                              {plan.storage}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-zinc-400 shrink-0">
                              <Network className="size-3.5 text-zinc-500" aria-hidden="true" />
                              <span>Traffic</span>
                            </span>
                            <span className="font-mono font-semibold text-zinc-100 tabular-nums truncate">
                              {plan.transferTb} TB/mo
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-zinc-400 shrink-0">
                              <Globe2 className="size-3.5 text-zinc-500" aria-hidden="true" />
                              <span>Hosted in</span>
                            </span>
                            <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-zinc-100 truncate">
                              <RegionCountryFlag
                                regionId={selectedRegionObj.id}
                                className="w-4 h-3 rounded-[2px]"
                              />
                              <span className="truncate">
                                {selectedRegionObj.city.split(",")[0]}, {selectedRegionObj.code}
                              </span>
                            </span>
                          </div>
                        </div>

                        <div className="mt-auto pt-4">
                          <div className="border-t border-white/[0.07] pt-3">
                            <div className="flex items-baseline gap-1 tabular-nums">
                              <span className="text-xl font-extrabold tracking-tight text-white">
                                {primaryPrice.formattedMonthly}
                              </span>
                              <span className="text-xs font-medium text-zinc-400">/mo</span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                              <span className="text-zinc-500">
                                {secondaryPrice.formattedMonthly}/mo
                              </span>
                              {primaryPrice.discountPct > 0 ? (
                                <span className="font-semibold text-emerald-400">
                                  Save {primaryPrice.discountPct}%
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div
                            className={`mt-3 flex min-h-[36px] w-full items-center justify-center rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                              active
                                ? "bg-sky-400 text-black"
                                : "border border-white/15 bg-white/[0.04] text-zinc-200 group-hover:border-sky-400/50 group-hover:text-white"
                            }`}
                          >
                            {active ? "Selected" : "Select Plan"}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* STEP 2: SERVER LOCATION */}
            <section className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-sky-400/15 border border-sky-400/30 font-mono text-xs font-bold text-sky-300">
                    2
                  </span>
                  <h2 className="text-base sm:text-lg font-bold text-white">
                    Server Location
                  </h2>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {INFRA_REGIONS.map((r) => {
                  const active = region === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setRegion(r.id)}
                      className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                        active
                          ? "border-sky-400 bg-[#0A0A0A]"
                          : "border-white/[0.08] bg-[#0A0A0A] hover:border-white/20"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <RegionCountryFlag regionId={r.id} className="w-6 h-4 rounded-[3px]" />
                          <span className="font-bold text-sm text-white">{r.name}</span>
                        </div>
                        <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
                          {r.code}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* STEP 3: OPERATING SYSTEM */}
            <section
              id="os-selection"
              className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-sky-400/15 border border-sky-400/30 font-mono text-xs font-bold text-sky-300">
                    3
                  </span>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-white">
                      Choose Operating System (or Custom ISO)
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Pre-hardened Linux, Windows Server &amp; Docker images — custom ISO mounting included
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(["all", "Linux", "Windows", "Apps"] as const).map((fam) => (
                    <button
                      key={fam}
                      type="button"
                      onClick={() => setOsFamilyFilter(fam)}
                      className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-3 py-1.5 font-medium transition-colors cursor-pointer ${
                        osFamilyFilter === fam
                          ? "bg-white text-black font-semibold"
                          : "border border-white/10 bg-white/[0.03] text-zinc-300 hover:text-white"
                      }`}
                    >
                      {fam === "all" ? "All OS" : fam}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {visibleOsImages.map((os) => {
                  const active = os.id === selectedOsId;
                  const available = osAvailability?.[os.id] === true;
                  return (
                    <button
                      key={os.id}
                      type="button"
                      onClick={() => setSelectedOsId(os.id)}
                      disabled={!available}
                      data-os-id={os.id}
                      className={`group relative rounded-xl border p-3.5 text-left transition-colors ${available ? "cursor-pointer" : "cursor-not-allowed opacity-50"} ${
                        active
                          ? "border-sky-400 bg-[#0A0A0A]"
                          : "border-white/[0.08] bg-[#0A0A0A] hover:border-white/20"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-white/[0.08] bg-[#050505]">
                          <OsBrandIcon
                            iconKey={os.iconKey}
                            color={os.brandColor}
                            className="size-5"
                          />
                        </span>
                        <span
                          className={`font-mono text-[10px] font-semibold ${
                            os.monthlyAddonUsd > 0
                              ? "text-amber-300"
                              : available
                                ? "text-emerald-400"
                                : "text-zinc-500"
                          }`}
                        >
                          {os.monthlyAddonUsd > 0
                            ? currency === "INR"
                              ? `+₹${os.monthlyAddonInr.toLocaleString("en-IN")}/mo`
                              : `+$${os.monthlyAddonUsd}/mo`
                            : available ? "Cloud image ready" : "Unavailable"}
                        </span>
                      </div>

                      <div className="mt-3">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-sm text-white">{os.label}</span>
                          {active && <Check className="size-4 text-sky-400 shrink-0" />}
                        </div>
                        <p className="font-mono text-[11px] text-sky-300">{os.version}</p>
                        <p className="mt-1 text-[11px] text-zinc-400 leading-snug">
                          {os.tagline}
                        </p>
                        {!available && (
                          <p className="mt-2 text-[10px] text-rose-300">
                            {os.family === "Windows"
                              ? "Windows deployment is not configured yet"
                              : "OS image currently unavailable"}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* STEP 4: HOSTNAME, BILLING (-15% / -20%) & IPv4 ADD-ONS */}
            <section className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-7 place-items-center rounded-lg bg-sky-400/15 border border-sky-400/30 font-mono text-xs font-bold text-sky-300">
                  4
                </span>
                <h2 className="text-base sm:text-lg font-bold text-white">
                  Hostname, Billing Discount &amp; IPv4 Options
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="spx-hostname" className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Server Hostname
                  </label>
                  <input
                    id="spx-hostname"
                    type="text"
                    value={hostnameInput}
                    onChange={(e) => setHostnameInput(e.target.value)}
                    placeholder="app-in-01.yourdomain.com"
                    className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#080808] px-3.5 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-sky-400"
                  />
                </div>

                <div>
                  <label htmlFor="spx-email" className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Delivery Email (IP &amp; Root SSH Credentials)
                  </label>
                  <input
                    id="spx-email"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#080808] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-sky-400"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="spx-sshkey" className="flex items-center gap-1.5 text-xs font-medium text-zinc-300 mb-1.5">
                  <KeyRound className="size-3.5 text-sky-400" aria-hidden="true" />
                  <span>SSH Public Key (Optional — leave blank for generated root password)</span>
                </label>
                <textarea
                  id="spx-sshkey"
                  rows={2}
                  value={sshPublicKey}
                  onChange={(e) => setSshPublicKey(e.target.value)}
                  placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI..."
                  className="w-full rounded-xl border border-white/15 bg-[#080808] px-3.5 py-2.5 text-xs font-mono text-white focus:outline-none focus:border-sky-400"
                />
              </div>

              {/* Billing Cycles: Monthly / Quarterly (-15%) / Annual (-20%) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(
                  [
                    { id: "monthly", label: "Monthly", badge: "Flexible" },
                    { id: "quarterly", label: "Quarterly (3 mo)", badge: "Save 15%" },
                    { id: "annual", label: "Annual (12 mo)", badge: "Save 20%" },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setBillingCycle(c.id)}
                    className={`min-h-[48px] rounded-xl border p-3 text-left transition-all cursor-pointer ${
                      billingCycle === c.id
                        ? "border-sky-400 bg-sky-400/10"
                        : "border-white/10 bg-[#080808] hover:border-white/25"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white">{c.label}</span>
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                        {c.badge}
                      </span>
                    </div>
                  </button>
                ))}
              </div>

              {/* Dedicated IPv4 ($3.50 / ₹299/mo), WireGuard & Nightly Backups */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div className="rounded-xl border border-white/10 bg-[#080808] p-3.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-white">
                      {selectedPlan.dedicatedIpv4Included ? "Extra IPv4" : "Dedicated IPv4"}
                    </span>
                    <span className="font-mono text-[10px] text-sky-300">
                      +₹{DEDICATED_IPV4_ADDON_INR} / ${DEDICATED_IPV4_ADDON_USD.toFixed(2)}
                    </span>
                  </div>
                  <p className="mt-1 text-[10px] text-zinc-400">
                    {selectedPlan.dedicatedIpv4Included
                      ? "1 Dedicated IPv4 already included"
                      : "Includes IPv6"}
                  </p>
                  <div className="mt-2.5 flex items-center gap-1.5">
                    {[0, 1, 2, 4].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setExtraIpv4(n)}
                        className={`min-h-[44px] sm:min-h-[34px] flex-1 rounded-lg py-1 font-mono text-xs cursor-pointer ${
                          extraIpv4 === n
                            ? "bg-sky-400 text-black font-bold"
                            : "bg-white/5 text-zinc-300 hover:bg-white/10"
                        }`}
                      >
                        {n === 0 ? "Base" : `+${n}`}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="min-h-[64px] rounded-xl border border-white/10 bg-[#080808] p-3.5 flex flex-col justify-between cursor-pointer hover:border-white/25">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">Private Network</span>
                    <input
                      type="checkbox"
                      checked={enableWireguardMesh}
                      onChange={(e) => setEnableWireguardMesh(e.target.checked)}
                      className="accent-sky-400 size-5"
                    />
                  </div>
                  <span className="mt-2 font-mono text-[11px] text-emerald-300">Included Free</span>
                </label>

                <label className="min-h-[64px] rounded-xl border border-white/10 bg-[#080808] p-3.5 flex flex-col justify-between cursor-pointer hover:border-white/25">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">Nightly Backups</span>
                    <input
                      type="checkbox"
                      checked={enableNightlyBackup}
                      onChange={(e) => setEnableNightlyBackup(e.target.checked)}
                      className="accent-sky-400 size-5"
                    />
                  </div>
                  <span className="mt-2 font-mono text-[11px] text-sky-300">
                    +₹679 / $8/mo
                  </span>
                </label>
              </div>
            </section>

            {/* STEP 5: CUSTOM PLAN ON WHATSAPP */}
            <section
              id="custom-plan"
              className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 place-items-center rounded-lg border border-white/[0.08] bg-[#0A0A0A] text-[#25D366]">
                    <WhatsAppLogo className="size-5" />
                  </span>
                  <div>
                    <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                      Custom India Builds &amp; Free Migration Assistance
                    </p>
                    <h2 className="text-base sm:text-lg font-bold text-white">
                      Need Custom Specs or Migration Help? Talk to Us on WhatsApp
                    </h2>
                  </div>
                </div>
                <span className="font-mono text-xs text-emerald-400">
                  {WHATSAPP_SUPPORT_DISPLAY}
                </span>
              </div>

              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Need extra storage, custom IPv4 subnets, multi-node Mumbai, India clusters, or free initial migration from your existing host? Send your requirements directly to our engineers.
              </p>

              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={customNotes}
                  onChange={(e) => setCustomNotes(e.target.value)}
                  placeholder="e.g., 64 GB ECC RAM, custom RAID storage, Mumbai, India node..."
                  className="min-h-[44px] flex-1 rounded-lg border border-white/10 bg-[#0A0A0A] px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                />
                <a
                  href={DISCORD_SUPPORT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 bg-[#0A0A0A] hover:border-white/25 px-4 py-2.5 text-xs sm:text-sm font-semibold text-zinc-200 hover:text-white transition-colors shrink-0"
                >
                  <DiscordLogo className="size-[18px] text-[#8B95FF]" />
                  <span>Join Discord</span>
                </a>
                <a
                  href={customPlanWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#25D366] hover:bg-[#2ee573] px-5 py-2.5 text-xs sm:text-sm font-bold text-black transition-colors shrink-0"
                >
                  <WhatsAppLogo className="size-[18px]" />
                  <span>Contact on WhatsApp</span>
                </a>
              </div>
            </section>
          </div>

          {/* RIGHT 4 COLUMNS: Sticky Order Summary */}
          <aside id="order-summary" className="scroll-mt-24 lg:col-span-4 lg:sticky lg:top-24 space-y-4 min-w-0">
            <div className="rounded-2xl border border-white/10 bg-[#050505] p-5 sm:p-6 space-y-5">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-4">
                <div className="min-w-0">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-sky-400 truncate">
                    {selectedPlan.cpuAllocation}
                  </p>
                  <h3 className="text-lg font-bold text-white mt-0.5 truncate">{selectedPlan.name}</h3>
                </div>
                <Server className="size-5 text-sky-400 shrink-0" aria-hidden="true" />
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <span className="text-zinc-400 flex items-center gap-1.5 shrink-0">
                    <Cpu className="size-3.5 text-sky-400" /> Compute
                  </span>
                  <span className="font-mono text-white text-right min-w-0 break-words">
                    {selectedPlan.coresThreads} ({selectedPlan.cpuModel})
                  </span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-zinc-400 flex items-center gap-1.5 shrink-0">
                    <MemoryStick className="size-3.5 text-sky-400" /> Memory
                  </span>
                  <span className="font-mono text-white text-right min-w-0 break-words">{selectedPlan.ram}</span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-zinc-400 flex items-center gap-1.5 shrink-0">
                    <HardDrive className="size-3.5 text-sky-400" /> Storage
                  </span>
                  <span className="font-mono text-white text-right min-w-0 break-words">{selectedPlan.storage}</span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-zinc-400 flex items-center gap-1.5 shrink-0">
                    <Network className="size-3.5 text-sky-400" /> Bandwidth
                  </span>
                  <span className="font-mono text-white text-right min-w-0 break-words">
                    {selectedPlan.transferTb} TB · 10 Mbps soft cap
                  </span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-zinc-400 flex items-center gap-1.5 shrink-0">
                    <Globe2 className="size-3.5 text-sky-400" /> India Node
                  </span>
                  <span className="inline-flex items-center justify-end gap-1.5 font-mono text-white text-right min-w-0 break-words">
                    <RegionCountryFlag regionId={selectedRegionObj.id} className="w-4 h-3 rounded-[2px]" />
                    <span>{selectedRegionObj.name}</span>
                  </span>
                </div>

                <div className="rounded-xl border border-white/10 bg-[#080808] p-3 flex items-center gap-3 mt-2">
                  <OsBrandIcon
                    iconKey={selectedOs.iconKey}
                    color={selectedOs.brandColor}
                    className="size-5 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">
                      {selectedOs.label} {selectedOs.version}
                    </p>
                    <p className="text-[10px] text-zinc-400 truncate">{selectedOs.tagline}</p>
                  </div>
                </div>
              </div>

              <div className="border-t border-white/10 pt-4 space-y-1.5 tabular-nums">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-zinc-400">Monthly equivalent</span>
                  <span className="font-mono text-sm text-zinc-200">
                    {pricing.formattedMonthly}/mo{" "}
                    <span className="text-zinc-500">({secondaryPricing.formattedMonthly})</span>
                  </span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-semibold text-white">
                    Total ({pricing.cycleMonths} {pricing.cycleMonths === 1 ? "mo" : "mos"})
                  </span>
                  <div className="text-right">
                    <span className="font-mono text-2xl font-extrabold text-sky-400 block">
                      {pricing.formattedTotal}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-400 block">
                      {secondaryPricing.formattedTotal}
                      {pricing.discountPct > 0 ? ` · ${pricing.discountPct}% off` : ""}
                    </span>
                    <span className="mt-1 inline-flex items-center justify-end gap-1 font-mono text-[11px] font-semibold text-[#C7D2FE]">
                      <SparrowxCoinIcon className="size-3.5" size={14} lowPriority />
                      <span>{inrPricing.totalAmount.toLocaleString("en-IN")} SparrowX Coins (1:1 ₹)</span>
                    </span>
                  </div>
                </div>
              </div>

              {orderError && (
                <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {orderError}
                </p>
              )}

              <PurchasePolicyNotice compact />

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleOpenCheckout}
                  disabled={osAvailability?.[selectedOs.id] !== true}
                  className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-45 px-4 py-3 text-sm font-bold text-black transition-colors cursor-pointer"
                >
                  <span>
                    {osAvailability?.[selectedOs.id] !== true
                      ? "Select an available OS image"
                      : "Deploy Server (Pay / Credits)"}
                  </span>
                  <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                </button>
                {osCheckError && <p className="text-xs text-rose-300">{osCheckError} Refresh the page to retry.</p>}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <a
                    href={DISCORD_SUPPORT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#0A0A0A] hover:border-white/25 px-3 py-2.5 text-xs font-semibold text-zinc-200 hover:text-white transition-colors"
                  >
                    <DiscordLogo className="size-4 text-[#8B95FF]" />
                    <span>Ask on Discord</span>
                  </a>
                  <a
                    href={directOrderWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#0A0A0A] hover:border-emerald-500/40 px-3 py-2.5 text-xs font-semibold text-emerald-300 transition-colors"
                  >
                    <WhatsAppLogo className="size-4 text-[#25D366]" />
                    <span>WhatsApp Quote</span>
                  </a>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400 pt-1">
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <ShieldCheck className="size-3.5" /> L3/L4 DDoS Shield
                </span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <RefreshCw className="size-3.5" /> Free Initial Migration
                </span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="size-3.5 text-sky-400" /> {selectedPlan.deployTime} deploy
                </span>
              </div>
            </div>
          </aside>
        </div>
      </main>

      {/* Mobile & Tablet Sticky Order Summary Bar (< lg) */}
      {!showUpiCheckout && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/12 bg-black/95 backdrop-blur-xl px-3.5 py-2.5">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="text-[11px] font-mono text-zinc-400 truncate">
                {selectedPlan.name} · {selectedRegionObj.code}
              </div>
              <div className="flex items-baseline gap-1.5 tabular-nums">
                <span className="font-mono text-base sm:text-lg font-extrabold text-sky-400">
                  {pricing.formattedTotal}
                </span>
                <span className="font-mono text-[10px] text-zinc-400 truncate">
                  /{pricing.cycleMonths === 1 ? "mo" : `${pricing.cycleMonths}mo`}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href="#order-summary"
                className="min-h-[44px] inline-flex items-center justify-center rounded-lg border border-white/15 bg-[#0A0A0A] hover:bg-white/10 px-3 text-xs font-semibold text-zinc-200 transition-colors"
              >
                Summary
              </a>
              <button
                type="button"
                onClick={() => {
                  if (!contactEmail.trim() || !contactEmail.includes("@")) {
                    setOrderError("Enter a valid email address so we can deliver your server IP & SSH credentials.");
                    document.getElementById("spx-email")?.scrollIntoView({ behavior: "smooth", block: "center" });
                    document.getElementById("spx-email")?.focus();
                    return;
                  }
                  handleOpenCheckout();
                }}
                disabled={osAvailability?.[selectedOs.id] !== true}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-45 px-4 text-xs sm:text-sm font-bold text-black transition-colors cursor-pointer"
              >
                <span>Deploy</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      <SparrowxFooter service="infra" />

      <UpiAutoPayModal
        open={showUpiCheckout}
        onClose={() => setShowUpiCheckout(false)}
        service="infra"
        planId={selectedPlan.id}
        planName={`${selectedPlan.name} (${selectedOs.label} ${selectedOs.version})`}
        amountInr={inrPricing.totalAmount}
        customerEmail={contactEmail}
        metadata={{
          category: selectedPlan.category,
          region,
          os: `${selectedOs.label} ${selectedOs.version}`,
          osId: selectedOs.id,
          billingCycle,
          extraIpv4,
          enableNightlyBackup,
          enableWireguardMesh,
          ...(sshPublicKey.trim() ? { sshPublicKey: sshPublicKey.trim() } : {}),
          ...parsePlanHardwareSpecs(selectedPlan),
          hostname: hostnameInput || `${selectedPlan.id}.sparrowx.net`,
        }}
      />
    </div>
  );
}
