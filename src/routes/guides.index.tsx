import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Clock,
  Gamepad2,
  Gift,
  KeyRound,
  Lock,
  Search,
  Server,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import {
  ENGINEERING_GUIDES,
  GUIDE_CATEGORIES,
  type GuideCategory,
} from "@/services/platform/lib/guides-catalog";
import { buildMasterHref, buildProductHref } from "@/services/platform/lib/routing";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { DotMatrixWash } from "@/services/platform/components/landing/DotMatrixArt";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";

export const Route = createFileRoute("/guides/")({
  head: () => ({
    meta: [
      { title: "SparrowX Guides & Client Playbooks — Login, Coins, Free Services & Tutorials" },
      {
        name: "description",
        content:
          "Official SparrowX client guides and playbooks: how to sign in once, get SparrowX Coins (1 Coin = ₹1), claim Free Game Hosting and 10 GB Drop Vault, and run Cloud VPS, Game Servers, and private file drops.",
      },
      {
        name: "keywords",
        content:
          "sparrowx guides, how to use sparrowx, sparrowx coins guide, sparrowx free game hosting, sparrowx drop vault, sparrowx client login, mumbai cloud vps guide",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "SparrowX Guides & Client Playbooks" },
      {
        property: "og:description",
        content:
          "Step-by-step SparrowX playbooks covering account sign-in, SparrowX Coins, Free Services, Cloud Infra, Game Hosting, Drop Vault, and production tutorials.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/guides" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "SparrowX Guides & Client Playbooks" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "SparrowX Guides & Client Playbooks" },
      {
        name: "twitter:description",
        content:
          "Learn how SparrowX works: unified sign-in, SparrowX Coins, free game hosting, encrypted Drop Vault, and practical tutorials.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Guides & Client Playbooks" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/guides" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/guides" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/guides" },
      { rel: "icon", href: "/sparrowx-logo.png", type: "image/png" },
      { rel: "shortcut icon", href: "/sparrowx-logo.png" },
      { rel: "apple-touch-icon", href: "/sparrowx-logo.png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "CollectionPage",
              name: "SparrowX Guides & Client Playbooks",
              url: "https://sparrowx.net/guides",
              inLanguage: "en",
              description:
                "Step-by-step SparrowX client guides covering unified sign-in, SparrowX Coins, free services, cloud compute, game hosting, and encrypted file transfers.",
            },
            {
              "@type": "ItemList",
              itemListElement: ENGINEERING_GUIDES.map((g, idx) => ({
                "@type": "ListItem",
                position: idx + 1,
                name: g.title,
                url: `https://sparrowx.net/guides/${g.slug}`,
              })),
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Guides", item: "https://sparrowx.net/guides" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: GuidesIndexPage,
});

const CLIENT_WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Sign In Once",
    subtitle: "Google, GitHub, or Email",
    body: "Create one unified account at sparrowx.net/login. You receive a permanent 5-digit Client UID and stay signed in across Cloud Infra, Game Hosting, Drop Vault, and Billing.",
    href: "/login",
    cta: "Open Sign In",
    icon: KeyRound,
  },
  {
    step: "02",
    title: "Get SparrowX Coins",
    subtitle: "1 Coin = ₹1 INR",
    body: "Top up your unified wallet anytime in INR, redeem official community promo codes in your dashboard, or check out directly per order. Coins never expire.",
    href: "/billing",
    cta: "Open Coins Wallet",
    icon: Wallet,
  },
  {
    step: "03",
    title: "Start Free or Deploy",
    subtitle: "Zero credit card to try",
    body: "Claim a Batch #1 Free India Game Server, send zero-login encrypted drops on SparrowX Drop, or launch Mumbai Cloud VPS, Dedicated VDS, and paid Game Servers in seconds.",
    href: "/free-hosting",
    cta: "Explore Free Tier",
    icon: Gift,
  },
  {
    step: "04",
    title: "Manage & Auto-Renew",
    subtitle: "One Client Area",
    body: "Start, reboot, check live resource metrics, toggle Coins auto-renewal, download invoices, and reach human support on Discord, WhatsApp, or tickets from one place.",
    href: "/billing",
    cta: "Go to Billing Hub",
    icon: ShieldCheck,
  },
] as const;

function GuidesIndexPage() {
  const { resolvedTheme } = useDashboardTheme(true);
  const masterHomeHref = buildMasterHref("/");
  const infraHref = buildProductHref("infra");
  const dropHref = buildProductHref("drop");
  const [selectedCategory, setSelectedCategory] = useState<"All" | GuideCategory>("All");
  const [query, setQuery] = useState("");

  const filteredGuides = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ENGINEERING_GUIDES.filter((guide) => {
      if (selectedCategory !== "All" && guide.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        guide.title.toLowerCase().includes(q) ||
        guide.description.toLowerCase().includes(q) ||
        guide.category.toLowerCase().includes(q) ||
        guide.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [selectedCategory, query]);

  const activeServices = [
    {
      name: "Cloud Infra",
      domain: "infra.sparrowx.net",
      logo: "/sparrowx-logo.png",
      summary:
        "Mumbai, India Cloud VPS and 1:1 pinned-core Dedicated VDS with root SSH access, live metrics, snapshots, and transparent monthly pricing in INR and USD.",
      usage: "Best for web apps, APIs, databases, custom networks, and full-control Linux servers.",
      href: infraHref,
      guideHref: "/guides/how-to-choose-use-sparrowx-cloud-game-drop",
      cta: "Open Cloud Infra",
      icon: Server,
    },
    {
      name: "Game Hosting & Free Tier",
      domain: "sparrowx.net/game",
      logo: "/logos/sparrowx-main.png",
      summary:
        "Low-latency India game servers with 1-click panel launch, automated startup diagnostics, and Batch #1 Free Game Hosting with ₹0 renewals.",
      usage: "Best for Minecraft, FiveM, SA-MP / open.mp, Terraria, CS 1.6, Palworld, and bots.",
      href: buildMasterHref("/game"),
      guideHref: "/guides/sparrowx-free-services-game-hosting-drop-vault",
      cta: "Open Game Hosting",
      icon: Gamepad2,
    },
    {
      name: "Drop File Vault",
      domain: "file.sparrowx.net",
      logo: "/logos/sparrowx-drop.png",
      summary:
        "Browser-side encrypted quick drops with zero login required, plus a 10 GB Free Private Vault and scalable paid vaults up to 2 TB and 60 GB per file.",
      usage: "Best for private archives, modpacks, media assets, configs, and expiring share links.",
      href: dropHref,
      guideHref: "/guides/sparrowx-free-services-game-hosting-drop-vault",
      cta: "Open Drop Vault",
      icon: Lock,
    },
  ];

  return (
    <div
      data-dash-theme={resolvedTheme}
      className="spx-dash-root min-h-dvh overflow-x-clip bg-black text-[#F4F6FA] flex flex-col font-sans antialiased"
    >
      {/* Master-Matched Minimal Sticky Top Bar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-black/90 backdrop-blur-md pt-safe">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-7 min-w-0">
            <a href={masterHomeHref} className="flex items-center gap-2.5 shrink-0">
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Technologies Logo"
                width={26}
                height={26}
                className="size-[26px] object-contain shrink-0"
              />
              <span className="font-display font-bold text-[13px] tracking-[0.14em] text-white uppercase">
                SPARROWX
              </span>
            </a>

            <nav
              aria-label="Primary guides navigation"
              className="hidden md:flex items-center gap-6 text-[13px] font-medium text-zinc-400"
            >
              <a href={masterHomeHref} className="hover:text-white transition-colors">
                Home
              </a>
              <a
                href={buildMasterHref("/guides")}
                aria-current="page"
                className="text-white border-b border-[#5B87FF] py-4 -my-4"
              >
                Guides
              </a>
              <a href={buildMasterHref("/free-hosting")} className="hover:text-white transition-colors">
                Free Hosting
              </a>
              <a href={buildMasterHref("/billing")} className="inline-flex items-center gap-1.5 hover:text-white transition-colors">
                <SparrowxCoinIcon className="size-3.5" size={14} />
                <span>Coins</span>
              </a>
              <a href={buildMasterHref("/docs")} className="hover:text-white transition-colors">
                Docs
              </a>
              <a href={buildMasterHref("/contact")} className="hover:text-white transition-colors">
                Contact
              </a>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <DashboardThemeToggle compact />
            <a
              href={buildMasterHref("/login")}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-xs transition-colors whitespace-nowrap"
            >
              <span>Sign In</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* 1. MASTER-THEMED HERO SECTION */}
        <section className="relative border-b border-white/[0.08] bg-black overflow-hidden">
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] px-5 sm:px-10 py-14 sm:py-20 relative">
            <DotMatrixWash
              tone="blue"
              variant="radial"
              className="absolute inset-0 opacity-35 pointer-events-none"
            />
            <div className="relative z-10 max-w-3xl space-y-5">
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-[#93B4FF]">
                SparrowX Client Playbook &amp; Guides
              </p>
              <h1 className="font-display text-3xl sm:text-5xl md:text-[56px] font-bold tracking-[-0.03em] leading-[1.06]">
                <span className="block text-white">Everything you need to</span>
                <span className="block text-zinc-400">start and run on SparrowX.</span>
              </h1>
              <p className="text-sm sm:text-base text-zinc-400 leading-relaxed max-w-2xl">
                Clear, step-by-step guides on how SparrowX works — from your first unified login and
                getting SparrowX Coins (1 Coin = ₹1) to claiming Free Game Hosting, encrypting files in
                Drop Vault, and managing your Mumbai Cloud VPS and game servers.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href="#workflow"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-xs sm:text-[13px] transition-colors"
                >
                  <span>See Client Workflow</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </a>
                <a
                  href={buildMasterHref("/free-hosting")}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-white/[0.14] bg-[#0A0A0A] hover:border-white/[0.28] text-xs sm:text-[13px] font-medium text-white transition-colors"
                >
                  <span>Claim Free Hosting</span>
                  <ArrowUpRight className="size-3.5 text-emerald-400" aria-hidden="true" />
                </a>
                <a
                  href="#library"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-white/[0.1] hover:border-white/[0.22] text-xs sm:text-[13px] font-medium text-zinc-300 hover:text-white transition-colors"
                >
                  <span>Browse All {ENGINEERING_GUIDES.length} Guides</span>
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* 2. 4-STEP CLIENT WORKFLOW (LOGIN -> COINS -> FREE/PAID -> MANAGE) */}
        <section id="workflow" className="scroll-mt-16 border-b border-white/[0.08] bg-black">
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08]">
            <div className="px-5 sm:px-10 py-10 sm:py-12 border-b border-white/[0.08] flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2">
                <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-400">
                  Client Onboarding Workflow
                </p>
                <h2 className="font-display text-2xl sm:text-4xl font-bold tracking-[-0.025em] text-white">
                  From first sign-in to live server in minutes.
                </h2>
              </div>
              <a
                href="/guides/getting-started-sparrowx-account-login-workflow"
                className="inline-flex items-center gap-1.5 text-xs font-mono text-[#93B4FF] hover:text-white transition-colors shrink-0"
              >
                <span>Read full login walkthrough</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]">
              {CLIENT_WORKFLOW_STEPS.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.step}
                    className="p-6 sm:p-7 bg-[#050505] flex flex-col justify-between gap-6"
                  >
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[#93B4FF]">
                          STEP {item.step}
                        </span>
                        <Icon className="size-4 text-zinc-400" aria-hidden="true" />
                      </div>
                      <div>
                        <h3 className="font-display text-lg font-bold text-white tracking-tight">
                          {item.title}
                        </h3>
                        <p className="font-mono text-[11px] text-zinc-500 mt-0.5">{item.subtitle}</p>
                      </div>
                      <p className="text-xs sm:text-[13px] text-zinc-400 leading-relaxed">
                        {item.body}
                      </p>
                    </div>
                    <a
                      href={buildMasterHref(item.href)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200 hover:text-white transition-colors"
                    >
                      <span>{item.cta}</span>
                      <ArrowRight className="size-3.5 text-[#5B87FF]" aria-hidden="true" />
                    </a>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. SPARROWX COINS & FREE SERVICES BENTO (MATCHES MASTER LANDING BENTO) */}
        <section id="coins-and-free" className="scroll-mt-16 border-b border-white/[0.08] bg-black">
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] grid grid-cols-1 lg:grid-cols-12">
            {/* Left Cell: SparrowX Coins */}
            <div className="lg:col-span-6 relative overflow-hidden border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#050505] p-6 sm:p-10 flex flex-col justify-between gap-8">
              <DotMatrixWash
                tone="blue"
                variant="diagonal"
                className="absolute inset-0 opacity-30 pointer-events-none"
              />
              <div className="relative z-10 space-y-4">
                <div className="flex items-center gap-2.5">
                  <SparrowxCoinIcon className="size-6 shrink-0" size={24} />
                  <span className="font-mono text-xs uppercase tracking-[0.14em] text-[#93B4FF]">
                    SparrowX Coins · 1 Coin = ₹1 INR
                  </span>
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  How to get &amp; spend SparrowX Coins
                </h2>
                <p className="text-sm text-zinc-400 leading-relaxed">
                  SparrowX Coins are your unified prepaid wallet across Cloud Infra, Game Hosting, Drop
                  Vault upgrades, and monthly renewals. Top up once and keep every active service
                  renewing smoothly with zero expiry.
                </p>

                <ul className="space-y-2.5 pt-2 text-xs sm:text-[13px] text-zinc-300">
                  <li className="flex items-start gap-2.5">
                    <span className="font-mono text-[#93B4FF] shrink-0">01.</span>
                    <span>
                      <strong className="text-white">Instant Wallet Top-Up:</strong> Open{" "}
                      <a href={buildMasterHref("/billing")} className="underline decoration-white/25 hover:text-white">
                        /billing
                      </a>{" "}
                      or click the Coins pill in the header to add Coins in INR via UPI or supported checkout.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="font-mono text-[#93B4FF] shrink-0">02.</span>
                    <span>
                      <strong className="text-white">Official Promo Codes:</strong> Redeem verified
                      launch and community event codes inside your dashboard for instant bonus Coins.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="font-mono text-[#93B4FF] shrink-0">03.</span>
                    <span>
                      <strong className="text-white">One-Click Checkout &amp; Auto-Renew:</strong> Pay
                      new orders or settle invoices instantly and enable Auto-Renew for uninterrupted uptime.
                    </span>
                  </li>
                </ul>
              </div>

              <div className="relative z-10 flex flex-wrap items-center gap-3 pt-2">
                <a
                  href={buildMasterHref("/billing")}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-xs transition-colors"
                >
                  <span>Top Up Coins</span>
                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                </a>
                <a
                  href="/guides/sparrowx-coins-wallet-topup-promo-guide"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-white/[0.12] hover:border-white/[0.25] text-xs font-medium text-zinc-200 hover:text-white transition-colors"
                >
                  <span>Read Coins Guide</span>
                  <ArrowRight className="size-3.5 text-[#5B87FF]" aria-hidden="true" />
                </a>
              </div>
            </div>

            {/* Right Cell: Always-Free Services */}
            <div className="lg:col-span-6 relative overflow-hidden bg-[#050505] p-6 sm:p-10 flex flex-col justify-between gap-8">
              <DotMatrixWash
                tone="emerald"
                variant="streaks"
                className="absolute inset-y-0 right-0 w-3/4 opacity-25 pointer-events-none"
              />
              <div className="relative z-10 space-y-4">
                <p className="font-mono text-xs uppercase tracking-[0.14em] text-emerald-400">
                  Always-Free Services · ₹0 to Start
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  Start free — upgrade only when you grow
                </h2>
                <p className="text-sm text-zinc-400 leading-relaxed">
                  Try SparrowX immediately with real, useful free services — no credit card required to
                  deploy your first free game server or send encrypted files.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <a
                    href={buildMasterHref("/free-hosting")}
                    className="group rounded-xl border border-white/[0.1] bg-[#080808] hover:border-emerald-400/40 p-4 space-y-2 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">Free Game Hosting</span>
                      <ArrowUpRight className="size-3.5 text-emerald-400" aria-hidden="true" />
                    </div>
                    <p className="text-[12px] text-zinc-400 leading-relaxed">
                      Batch #1 India slots for open.mp, SA-MP, Terraria, CS 1.6, Minecraft Bedrock &amp;
                      PaperMC with free periodic renewals.
                    </p>
                  </a>

                  <a
                    href={dropHref}
                    className="group rounded-xl border border-white/[0.1] bg-[#080808] hover:border-[#5B87FF]/45 p-4 space-y-2 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">10 GB Free Drop Vault</span>
                      <ArrowUpRight className="size-3.5 text-[#93B4FF]" aria-hidden="true" />
                    </div>
                    <p className="text-[12px] text-zinc-400 leading-relaxed">
                      Zero-login encrypted quick drops plus 10 GB private cloud vault with browser-side
                      encryption and instant share links.
                    </p>
                  </a>
                </div>
              </div>

              <div className="relative z-10 flex flex-wrap items-center gap-3 pt-2">
                <a
                  href={buildMasterHref("/free-hosting")}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 font-semibold text-xs transition-colors"
                >
                  <span>Claim Free Game Server</span>
                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                </a>
                <a
                  href="/guides/sparrowx-free-services-game-hosting-drop-vault"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-white/[0.12] hover:border-white/[0.25] text-xs font-medium text-zinc-200 hover:text-white transition-colors"
                >
                  <span>Read Free Services Guide</span>
                  <ArrowRight className="size-3.5 text-[#5B87FF]" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* 4. HOW TO USE ACTIVE SPARROWX SERVICES */}
        <section className="border-b border-white/[0.08] bg-black">
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08]">
            <div className="px-5 sm:px-10 py-10 border-b border-white/[0.08] space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-400">
                Active Services Overview
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-white">
                Pick the right SparrowX service for your project
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
              {activeServices.map((svc) => (
                <div
                  key={svc.name}
                  className="p-6 sm:p-8 bg-[#050505] flex flex-col justify-between gap-6"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-center gap-3">
                      <img
                        src={svc.logo}
                        alt=""
                        aria-hidden="true"
                        width={28}
                        height={28}
                        className="size-7 rounded-md object-contain border border-white/[0.12] bg-black p-1 shrink-0"
                      />
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-bold text-white truncate">
                          {svc.name}
                        </h3>
                        <p className="font-mono text-[11px] text-zinc-500 truncate">{svc.domain}</p>
                      </div>
                    </div>
                    <p className="text-xs sm:text-[13px] text-zinc-300 leading-relaxed">
                      {svc.summary}
                    </p>
                    <p className="text-[12px] text-zinc-400 leading-relaxed border-l-2 border-[#5B87FF]/50 pl-3">
                      {svc.usage}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-white/[0.08]">
                    <a
                      href={svc.href}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-white hover:text-[#93B4FF] transition-colors"
                    >
                      <span>{svc.cta}</span>
                      <ArrowUpRight className="size-3.5 text-[#5B87FF]" aria-hidden="true" />
                    </a>
                    <span className="text-zinc-700" aria-hidden="true">·</span>
                    <a
                      href={svc.guideHref}
                      className="text-xs text-zinc-400 hover:text-white transition-colors"
                    >
                      Usage guide
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 5. FULL SEARCHABLE GUIDES & TUTORIALS LIBRARY */}
        <section id="library" className="scroll-mt-16 bg-black">
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] px-5 sm:px-10 py-14 sm:py-16 space-y-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-400">
                  Complete Knowledgebase · {ENGINEERING_GUIDES.length} Guides
                </p>
                <h2 className="font-display text-2xl sm:text-4xl font-bold tracking-[-0.025em] text-white">
                  Platform Playbooks &amp; Technical Tutorials
                </h2>
              </div>

              <div className="relative w-full lg:w-80">
                <Search
                  className="size-3.5 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search guides (e.g. Coins, Login, Free, VPS)"
                  aria-label="Search SparrowX guides"
                  className="w-full min-h-[40px] pl-10 pr-3 py-2 rounded-lg bg-[#080808] border border-white/[0.12] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus-visible:border-[#5B87FF] focus-visible:ring-2 focus-visible:ring-[#5B87FF]/25 transition-colors"
                />
              </div>
            </div>

            {/* Category Filter Chips */}
            <div
              className="flex flex-wrap gap-2 border-y border-white/[0.08] py-4"
              role="group"
              aria-label="Filter guides by category"
            >
              {(["All", ...GUIDE_CATEGORIES] as const).map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[#F4F4F5] text-[#06070A] font-semibold"
                        : "bg-[#080808] text-zinc-300 hover:bg-[#121216] hover:text-white border border-white/[0.1]"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            {/* Guide Cards Grid */}
            {filteredGuides.length === 0 ? (
              <div className="rounded-xl border border-white/[0.1] bg-[#080808] p-10 text-center space-y-3">
                <p className="text-sm text-zinc-300">No guides matched your search.</p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setSelectedCategory("All");
                  }}
                  className="px-4 py-2 rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] text-xs font-semibold cursor-pointer transition-colors"
                >
                  Show all {ENGINEERING_GUIDES.length} guides
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredGuides.map((guide) => {
                  const isPlatform = guide.category === "SparrowX Platform";
                  return (
                    <a
                      key={guide.slug}
                      href={`/guides/${guide.slug}`}
                      className="group rounded-xl border border-white/[0.1] bg-[#080808] hover:border-white/[0.24] p-6 flex flex-col justify-between gap-5 transition-colors"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-400">
                          <span className={isPlatform ? "text-emerald-400" : "text-[#93B4FF]"}>
                            {guide.category}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="size-3" aria-hidden="true" />
                            {guide.readTimeMinutes} min read
                          </span>
                        </div>
                        <h3 className="font-display text-lg font-bold text-white leading-snug group-hover:text-[#93B4FF] transition-colors">
                          {guide.title}
                        </h3>
                        <p className="text-xs sm:text-[13px] text-zinc-400 leading-relaxed line-clamp-3">
                          {guide.description}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.08] text-xs">
                        <span className="font-mono text-[11px] text-zinc-500">
                          Updated {guide.updatedAt}
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium text-zinc-200 group-hover:text-white">
                          Read guide
                          <ArrowRight
                            className="size-3.5 text-[#5B87FF] transition-transform group-hover:translate-x-0.5"
                            aria-hidden="true"
                          />
                        </span>
                      </div>
                    </a>
                  );
                })}
              </div>
            )}

            {/* Support CTA Strip */}
            <div className="rounded-xl border border-white/[0.1] bg-[#050505] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="space-y-1.5 max-w-2xl">
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#93B4FF]">
                  Need Direct Help?
                </p>
                <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                  Questions about Coins, Free Hosting, or picking a server plan?
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Open a support ticket in your Billing Hub or contact our team with your 5-digit Client
                  UID for fast human assistance.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <a
                  href={buildMasterHref("/contact")}
                  className="px-4 py-2.5 rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-xs transition-colors"
                >
                  Contact Support
                </a>
                <a
                  href={buildMasterHref("/docs")}
                  className="px-4 py-2.5 rounded-md border border-white/[0.12] hover:border-white/[0.25] text-xs font-medium text-zinc-200 hover:text-white transition-colors"
                >
                  Open Docs Hub
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <SparrowxFooter />
    </div>
  );
}
