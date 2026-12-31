import React, { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowRight,
  CreditCard,
  Database,
  Gamepad2,
  HardDrive,
  Lock,
  Rocket,
  Server,
  Webhook,
} from "lucide-react";
import { buildNoIndexHead } from "@/services/platform/lib/seo-profiles";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { ClientBillingHub } from "@/services/billing/components/ClientBillingHub";
import { UpiAutoPayModal, type UpiCheckoutOrder } from "@/services/billing/components/UpiAutoPayModal";
import { PurchasePolicyNotice } from "@/services/billing/components/PurchasePolicyNotice";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import {
  isServiceEnabled,
  isServiceTemporarilyDisabled,
} from "@/services/platform/lib/service-availability";
import { DROP_PAID_PLANS } from "@/services/drop/lib/drop-plans";

export const Route = createFileRoute("/billing")({
  head: () =>
    buildNoIndexHead(
      "Billing & Wallet — SparrowX",
      "Manage your SparrowX Coins wallet, invoices, and active cloud subscriptions.",
    ),
  component: BillingPage,
});

type ServiceCategory = "all" | "infra" | "game" | "db" | "drop" | "deploy" | "gateway";

interface BillingCatalogItem {
  id: string;
  category: Exclude<ServiceCategory, "all">;
  service: UpiCheckoutOrder["service"];
  planId: string;
  name: string;
  description: string;
  priceInr: number;
  unitLabel: string;
  href?: string;
  ctaLabel?: string;
}

const CREDIT_PRESETS = [100, 250, 500, 1500, 3000, 10000];

const CATEGORY_TABS: Array<{ id: ServiceCategory; label: string }> = [
  { id: "all", label: "All" },
  { id: "infra", label: "VPS & VDS" },
  { id: "game", label: "Game Hosting" },
  { id: "db", label: "Cloud DB" },
  { id: "drop", label: "Drop" },
  { id: "deploy", label: "Deploy" },
  { id: "gateway", label: "API Gateway" },
];

const BILLING_CATALOG: BillingCatalogItem[] = [
  {
    id: "infra-vps",
    category: "infra",
    service: "infra",
    planId: "xeon-vps-1",
    name: "Cloud VPS (KVM NVMe)",
    description: "Pick OS, region, and hostname before checkout.",
    priceInr: 420,
    unitLabel: "from ₹420/mo",
    href: "/infra/configure",
    ctaLabel: "Configure VPS",
  },
  {
    id: "infra-vds",
    category: "infra",
    service: "infra",
    planId: "xeon-vds-1",
    name: "Dedicated VDS (Pinned Cores)",
    description: "Unshared cores and memory for sustained load.",
    priceInr: 1999,
    unitLabel: "from ₹1,999/mo",
    href: "/infra/configure",
    ctaLabel: "Configure VDS",
  },
  {
    id: "game-starter",
    category: "game",
    service: "game",
    planId: "game-starter",
    name: "Game Hosting",
    description: "Low-latency APAC game servers with instant Pterodactyl panel provisioning.",
    priceInr: 199,
    unitLabel: "from ₹199/mo",
    href: "/game/dashboard",
    ctaLabel: "Deploy Game Server",
  },
  {
    id: "db-starter",
    category: "db",
    service: "db",
    planId: "db-starter",
    name: "Startup Postgres",
    description: "10 GB isolated PostgreSQL + pgvector with SSL.",
    priceInr: 399,
    unitLabel: "₹399/mo",
  },
  {
    id: "db-pro",
    category: "db",
    service: "db",
    planId: "db-pro",
    name: "Pro Vector Cluster",
    description: "50 GB PostgreSQL + HNSW pgvector & 100 connections.",
    priceInr: 1199,
    unitLabel: "₹1,199/mo",
  },
  ...DROP_PAID_PLANS.map((plan): BillingCatalogItem => ({
    id: plan.id,
    category: "drop",
    service: "drop",
    planId: plan.id,
    name: `Drop ${plan.name} (${plan.maxUploadLabel} Upload)`,
    description: `${plan.shortQuotaLabel} saved vault · up to ${plan.maxUploadLabel} max per file with resumable uploads.`,
    priceInr: plan.priceMonthlyInr,
    unitLabel: `₹${plan.priceMonthlyInr}/mo`,
  })),
  {
    id: "deploy-pro",
    category: "deploy",
    service: "deploy",
    planId: "deploy-pro",
    name: "Deploy Pro",
    description: "Git-to-edge app hosting with custom domains.",
    priceInr: 499,
    unitLabel: "₹499/mo",
  },
  {
    id: "gateway-pro",
    category: "gateway",
    service: "gateway",
    planId: "gateway-pro",
    name: "API Gateway Pro",
    description: "Managed PostgREST endpoints & scoped API keys.",
    priceInr: 499,
    unitLabel: "₹499/mo",
  },
];

function categoryIcon(category: Exclude<ServiceCategory, "all">) {
  switch (category) {
    case "infra":
      return <Server className="size-4 text-zinc-300" aria-hidden="true" />;
    case "game":
      return <Gamepad2 className="size-4 text-zinc-300" aria-hidden="true" />;
    case "db":
      return <Database className="size-4 text-zinc-300" aria-hidden="true" />;
    case "drop":
      return <HardDrive className="size-4 text-zinc-300" aria-hidden="true" />;
    case "deploy":
      return <Rocket className="size-4 text-zinc-300" aria-hidden="true" />;
    case "gateway":
      return <Webhook className="size-4 text-zinc-300" aria-hidden="true" />;
  }
}

function BillingPage() {
  const [authenticated, setAuthenticated] = useState(false);
  const { resolvedTheme: dashTheme } = useDashboardTheme(true);
  const [userEmail, setUserEmail] = useState("");
  const [credits, setCredits] = useState(0);
  const [loadingWallet, setLoadingWallet] = useState(true);
  const [topupAmount, setTopupAmount] = useState(500);
  const [activeCategory, setActiveCategory] = useState<ServiceCategory>("all");
  const [checkout, setCheckout] = useState<{
    service: UpiCheckoutOrder["service"];
    planId: string;
    planName: string;
    amountInr: number;
  } | null>(null);

  const loadWallet = useCallback(async () => {
    setLoadingWallet(true);
    try {
      const res = await fetch("/api/pay/wallet", { credentials: "include", cache: "no-store" });
      if (!res.ok) {
        setAuthenticated(false);
        return;
      }
      const json = (await res.json()) as {
        ok?: boolean;
        authenticated?: boolean;
        email?: string;
        coins?: number;
      };
      setAuthenticated(Boolean(json.authenticated));
      setUserEmail(json.email || "");
      setCredits(typeof json.coins === "number" ? json.coins : 0);
    } catch {
      setAuthenticated(false);
    } finally {
      setLoadingWallet(false);
    }
  }, []);

  useEffect(() => {
    void loadWallet();
    const onUpdated = () => void loadWallet();
    window.addEventListener("sparrowx:wallet-updated", onUpdated);
    return () => window.removeEventListener("sparrowx:wallet-updated", onUpdated);
  }, [loadWallet]);

  const handleOpenCheckout = (target: {
    service: UpiCheckoutOrder["service"];
    planId: string;
    planName: string;
    amountInr: number;
  }) => {
    if (!authenticated || !userEmail) {
      window.location.href = `/login?next=${encodeURIComponent("/billing")}`;
      return;
    }
    setCheckout(target);
  };

  const isCategoryEnabled = (cat: ServiceCategory) => {
    if (cat === "all") return true;
    return isServiceEnabled(cat);
  };

  const activeCategoryTabs = CATEGORY_TABS.filter((cat) => isCategoryEnabled(cat.id));
  const enabledCatalog = BILLING_CATALOG.filter((item) => isCategoryEnabled(item.category));

  const visiblePlans =
    activeCategory === "all"
      ? enabledCatalog
      : enabledCatalog.filter((item) => item.category === activeCategory);

  const safeTopup = Math.max(10, Math.min(500_000, Math.round(Number(topupAmount) || 0)));

  if (isServiceTemporarilyDisabled("billing")) {
    return <ServiceDisabledNotice service="billing" />;
  }

  return (
    <div
      className="spx-dash-root min-h-screen bg-[#07090d] text-white flex flex-col font-sans overflow-x-clip"
      data-dash-theme={dashTheme}
    >
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#07090d]/95 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto min-h-15 py-2 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <a href="/" className="flex items-center gap-2 sm:gap-2.5 shrink-0 min-w-0">
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX"
              width={28}
              height={28}
              className="size-7 object-contain shrink-0"
            />
            <span className="font-semibold text-sm tracking-tight text-white">SparrowX</span>
            <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full border border-white/[0.12] bg-white/[0.05] text-[11px] font-medium text-zinc-300">
              Billing
            </span>
          </a>

          <nav aria-label="Services" className="hidden md:flex items-center gap-5 text-xs text-zinc-400">
            <a href="/" className="hover:text-white transition-colors">Home</a>
            {isServiceEnabled("infra") && (
              <a href="https://infra.sparrowx.net" className="hover:text-white transition-colors">Infra</a>
            )}
            {isServiceEnabled("game") && (
              <a href="/game" className="hover:text-white transition-colors">Game</a>
            )}
            {isServiceEnabled("db") && (
              <a href="https://db.sparrowx.net" className="hover:text-white transition-colors">DB</a>
            )}
            {isServiceEnabled("drop") && (
              <a href="https://file.sparrowx.net" className="hover:text-white transition-colors">Drop</a>
            )}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 text-xs min-w-0">
            <DashboardThemeToggle compact />
            {authenticated && userEmail ? (
              <span className="px-2.5 sm:px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080808] font-mono text-[11px] text-zinc-300 max-w-[120px] sm:max-w-[180px] truncate">
                {userEmail}
              </span>
            ) : (
              <a
                href="/login?next=/billing"
                className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 h-11 sm:h-9 px-3 sm:px-3.5 rounded-lg bg-white hover:bg-zinc-200 text-black font-semibold transition-colors shrink-0"
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Sign In</span>
              </a>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-1 max-w-6xl w-full min-w-0 mx-auto px-4 sm:px-8 py-8 sm:py-14 space-y-10 sm:space-y-14">
        {/* Asymmetric Top Overview & Sparrow Credits Top-Up */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-7 items-stretch">
          <div className="lg:col-span-5 min-w-0 rounded-2xl border border-white/[0.08] bg-[#0c1018] p-5 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-2">
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                Billing &amp; Credits
              </h1>
              <p className="text-sm text-zinc-400 leading-relaxed">
                1 Credit = ₹1 · Instant Pay
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#07090d] p-3.5 sm:p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <SparrowxCoinIcon className="size-7 shrink-0" size={28} lowPriority />
                <div className="min-w-0 tabular-nums">
                  <div className="text-[11px] text-zinc-400">Available balance</div>
                  <div className="text-xl sm:text-2xl font-semibold text-white font-mono truncate">
                    {loadingWallet
                      ? "…"
                      : authenticated
                        ? `${credits.toLocaleString("en-IN")}`
                        : "—"}
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                Pay Live
              </span>
            </div>
          </div>

          <div className="lg:col-span-7 min-w-0 rounded-2xl border border-white/[0.08] bg-[#0c1018] p-5 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-white">Add Sparrow Credits</h2>
              <p className="text-xs text-zinc-400">
                Top up once and pay instantly across every service.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {CREDIT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={safeTopup === preset}
                  onClick={() => setTopupAmount(preset)}
                  className={`min-h-[44px] sm:h-10 rounded-lg border text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                    safeTopup === preset
                      ? "border-white bg-white text-black font-semibold"
                      : "border-white/[0.12] bg-[#000000] text-zinc-300 hover:border-white/30"
                  }`}
                >
                  ₹{preset.toLocaleString("en-IN")}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
              <div className="flex-1 space-y-1">
                <label htmlFor="billing-custom-amount" className="text-xs text-zinc-400 block">
                  Custom amount (₹10 – ₹500,000)
                </label>
                <input
                  id="billing-custom-amount"
                  type="number"
                  min={10}
                  max={500000}
                  value={topupAmount}
                  onChange={(e) => setTopupAmount(Number(e.target.value) || 0)}
                  className="w-full h-11 rounded-xl border border-white/[0.12] bg-[#000000] px-3.5 text-sm font-mono text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  handleOpenCheckout({
                    service: "wallet",
                    planId: `coins-${safeTopup}`,
                    planName: `${safeTopup.toLocaleString("en-IN")} Sparrow Credits`,
                    amountInr: safeTopup,
                  })
                }
                className="h-11 px-6 rounded-xl bg-white hover:bg-zinc-200 text-black text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shrink-0"
              >
                <CreditCard className="size-4" aria-hidden="true" />
                <span>Top up ₹{safeTopup.toLocaleString("en-IN")}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Section 2: All Services Catalog */}
        <section className="space-y-6 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <h2 className="text-xl font-semibold text-white tracking-tight">Plans &amp; Services</h2>
            <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-1">
              {activeCategoryTabs.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={activeCategory === cat.id}
                  onClick={() => setActiveCategory(cat.id)}
                  className={`min-h-[44px] sm:min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    activeCategory === cat.id
                      ? "bg-white text-black font-semibold"
                      : "border border-white/[0.1] bg-[#080808] text-zinc-400 hover:text-white"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
            {visiblePlans.map((plan) => (
              <div
                key={plan.id}
                className="min-w-0 rounded-2xl border border-white/[0.08] bg-[#0c1018] p-5 sm:p-6 flex flex-col justify-between gap-6"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="size-8 rounded-lg border border-white/[0.1] bg-[#000000] grid place-items-center shrink-0">
                      {categoryIcon(plan.category)}
                    </span>
                    <span className="text-sm font-mono font-semibold text-white tabular-nums">
                      {plan.unitLabel}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-white">{plan.name}</h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">{plan.description}</p>
                </div>

                {plan.href ? (
                  <a
                    href={plan.href}
                    className="min-h-[44px] sm:h-10 rounded-lg border border-white/[0.14] bg-[#000000] hover:bg-white/[0.08] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span>{plan.ctaLabel || "Configure"}</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      handleOpenCheckout({
                        service: plan.service,
                        planId: plan.planId,
                        planName: plan.name,
                        amountInr: plan.priceInr,
                      })
                    }
                    className="min-h-[44px] sm:h-10 rounded-lg bg-white hover:bg-zinc-200 text-xs font-semibold text-black inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <span>Pay ₹{plan.priceInr.toLocaleString("en-IN")}</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <PurchasePolicyNotice className="max-w-2xl" />
        </section>

        {/* Section 3: Active Services, Invoices & Support Tickets */}
        <section className="space-y-6 pt-6 border-t border-white/[0.08] min-w-0">
          <h2 className="text-xl font-semibold text-white tracking-tight">
            Services, Invoices &amp; Support
          </h2>
          {authenticated && userEmail ? (
            <ClientBillingHub initialTab="overview" customerEmail={userEmail} />
          ) : (
            <div className="rounded-2xl border border-white/[0.09] bg-[#080808] p-6 sm:p-8 text-center space-y-3">
              <p className="text-sm text-zinc-300">
                Sign in to view your active services, download invoices, and manage support tickets.
              </p>
              <a
                href="/login?next=/billing"
                className="inline-flex items-center gap-2 min-h-[44px] sm:h-10 px-5 rounded-lg bg-white hover:bg-zinc-200 text-black text-xs font-semibold transition-colors"
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Sign in to view billing</span>
              </a>
            </div>
          )}
        </section>
      </main>

      <SparrowxFooter />

      {checkout && (
        <UpiAutoPayModal
          open={true}
          onClose={() => setCheckout(null)}
          service={checkout.service}
          planId={checkout.planId}
          planName={checkout.planName}
          amountInr={checkout.amountInr}
          customerEmail={userEmail}
          onPaymentConfirmed={() => {
            void loadWallet();
          }}
        />
      )}
    </div>
  );
}
