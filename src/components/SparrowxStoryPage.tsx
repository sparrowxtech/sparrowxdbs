import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Globe,
  HeartHandshake,
  Menu,
  Scale,
  ShieldCheck,
  X,
} from "lucide-react";
import { SparrowxFooter } from "@/components/SparrowxFooter";
import { SparrowxAmbientBackdrop } from "@/components/landing/SparrowxAmbientBackdrop";
import {
  DotMatrixSparrowBackdrop,
  DotMatrixWash,
  HalftoneHorizonArc,
} from "@/components/landing/DotMatrixArt";
import { SupportChannelButtons } from "@/components/support/SupportChannelButtons";
import { buildMasterHref, buildProductHref } from "@/lib/routing";

const STORY_CHAPTERS = [
  {
    id: "origin",
    label: "3:14 AM Origin",
    ambient: "hero",
    dotClass: "bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.85)]",
  },
  {
    id: "frustration",
    label: "The Frustration",
    ambient: "chapter-isolation",
    dotClass: "bg-violet-400 shadow-[0_0_10px_rgba(167,139,250,0.85)]",
  },
  {
    id: "hard-lessons",
    label: "Hard Lessons",
    ambient: "story",
    dotClass: "bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.85)]",
  },
  {
    id: "why-sparrowx",
    label: "Why SparrowX",
    ambient: "chapter-deploy",
    dotClass: "bg-[#5B87FF] shadow-[0_0_10px_rgba(91,135,255,0.9)]",
  },
  {
    id: "promises",
    label: "Four Promises",
    ambient: "chapter-security",
    dotClass: "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.85)]",
  },
  {
    id: "beginning",
    label: "Only the Beginning",
    ambient: "hero",
    dotClass: "bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.9)]",
  },
] as const;

const PROMISES = [
  {
    title: "Radical Honesty Over Marketing Hype",
    heart: "🤍",
    icon: Scale,
    accentText: "text-[#FDE68A]",
    accentBorder: "hover:border-amber-400/40",
    spotColor: "rgba(245, 158, 11, 0.14)",
    body: "If a plan uses fair-share vCPUs, we tell you. If a plan gives you 1:1 pinned dedicated cores, we guarantee it. If bandwidth has a monthly limit, we state it upfront with soft throttling—never surprise overage bills that drain your account overnight.",
  },
  {
    title: "Strategic Footprint Across India, Singapore & Sydney",
    heart: "💙",
    icon: Globe,
    accentText: "text-[#93B4FF]",
    accentBorder: "hover:border-[#5B87FF]/45",
    spotColor: "rgba(91, 135, 255, 0.16)",
    body: "Whether your users need ultra-low-latency domestic routing in India, a central Southeast Asian hub in Singapore, or fast Oceania connectivity in Sydney, we place your workloads close to the people who actually use them.",
  },
  {
    title: "Security Baked Into the Network",
    heart: "❤️‍🔥",
    icon: ShieldCheck,
    accentText: "text-emerald-300",
    accentBorder: "hover:border-emerald-400/40",
    spotColor: "rgba(16, 185, 129, 0.15)",
    body: "We live and breathe cybersecurity. Your servers aren’t just thrown onto the open internet and left to fend for themselves; we engineer our network layers to shield your workloads from common attacks before they ever reach your application.",
  },
  {
    title: "Support From Humans Who Actually Care",
    heart: "❤️",
    icon: HeartHandshake,
    accentText: "text-rose-300",
    accentBorder: "hover:border-rose-400/45",
    spotColor: "rgba(244, 63, 94, 0.16)",
    body: "When you message SparrowX, you aren’t talking to a script. You are talking to the people who built the network—people who know what it feels like to stay up all night making a project work, and who treat your uptime like our own reputation depends on it. Because it does.",
  },
] as const;

export function SparrowxStoryPage() {
  const [activeChapter, setActiveChapter] = useState<string>("origin");
  const [ambientChapter, setAmbientChapter] = useState<string>("hero");
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const heroRef = useRef<HTMLElement | null>(null);
  const scrollProgressRef = useRef<HTMLDivElement | null>(null);

  const masterHomeHref = buildMasterHref("/");
  const platformsHref = `${masterHomeHref}#products`;
  const contactHref = `${masterHomeHref}#contact`;

  // Subtle pointer-reactive glow matching SparrowxMasterLanding
  const handleHeroPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const el = heroRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    el.style.setProperty("--hx", `${x.toFixed(1)}%`);
    el.style.setProperty("--hy", `${y.toFixed(1)}%`);
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${(e.clientX - rect.left).toFixed(0)}px`);
    el.style.setProperty("--my", `${(e.clientY - rect.top).toFixed(0)}px`);
  };

  // Close mobile nav drawer on Escape
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  // Active chapter tracker synced with SparrowxAmbientBackdrop
  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const match = STORY_CHAPTERS.find((c) => c.id === entry.target.id);
            if (match) {
              setActiveChapter(match.id);
              setAmbientChapter(match.ambient);
            }
          }
        }
      },
      { rootMargin: "-28% 0px -54% 0px" },
    );

    STORY_CHAPTERS.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  // Progressive fallback for browsers without CSS Scroll-Driven Animations
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hasCssSupports =
      typeof CSS !== "undefined" && typeof CSS.supports === "function";

    const supportsScrollTimeline =
      hasCssSupports && CSS.supports("animation-timeline", "scroll()");
    let cleanupScrollProgress: (() => void) | undefined;

    if (!supportsScrollTimeline && !reduced && scrollProgressRef.current) {
      const bar = scrollProgressRef.current;
      const updateBar = () => {
        const scrollable = document.documentElement.scrollHeight - window.innerHeight;
        const pct = scrollable > 0 ? Math.max(0, Math.min(1, window.scrollY / scrollable)) : 0;
        bar.style.transform = `scaleX(${pct.toFixed(4)})`;
      };
      updateBar();
      window.addEventListener("scroll", updateBar, { passive: true });
      cleanupScrollProgress = () => window.removeEventListener("scroll", updateBar);
    }

    const supportsViewTimeline =
      hasCssSupports &&
      CSS.supports("(animation-timeline: view()) and (animation-range: entry)");
    let cleanupRevealObserver: (() => void) | undefined;
    const root = rootRef.current;

    if (root) {
      const nodes = Array.from(
        root.querySelectorAll<HTMLElement>(".spx-scroll-reveal, .spx-scroll-reveal-visual"),
      );
      if (reduced || supportsViewTimeline || typeof IntersectionObserver === "undefined") {
        nodes.forEach((el) => {
          el.classList.remove("spx-io-pending");
          el.classList.remove("spx-io-visible");
        });
      } else {
        const revealObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                entry.target.classList.remove("spx-io-pending");
                entry.target.classList.add("spx-io-visible");
                revealObserver.unobserve(entry.target);
              }
            }
          },
          { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
        );
        nodes.forEach((el) => {
          const rect = el.getBoundingClientRect();
          if (rect.top > window.innerHeight * 0.92) {
            el.classList.add("spx-io-pending");
            revealObserver.observe(el);
          }
        });
        cleanupRevealObserver = () => revealObserver.disconnect();
      }
    }

    return () => {
      cleanupScrollProgress?.();
      cleanupRevealObserver?.();
    };
  }, []);

  return (
    <div
      ref={rootRef}
      data-spx-motion="active"
      className="min-h-screen bg-[#06070A] text-[#F4F6FA] font-sans antialiased selection:bg-[#5B87FF]/35 selection:text-white flex flex-col relative overflow-x-clip"
    >
      {/* Matching Master Landing Sovereign Ambient Canvas Backdrop */}
      <SparrowxAmbientBackdrop activeChapter={ambientChapter} />

      {/* =====================================================================
          CLEAN ARCHITECTURAL TOP NAVBAR (Matches SparrowxMasterLanding)
         ===================================================================== */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#06070A]/85 backdrop-blur-md">
        <div
          ref={scrollProgressRef}
          aria-hidden="true"
          className="spx-scroll-progress-bar"
        />
        <div className="max-w-[1280px] mx-auto min-h-14 py-2 px-4 sm:px-6 flex items-center justify-between gap-4 border-x border-white/[0.08]">
          {/* Left: Official Master Landing Logo + Primary Site Links */}
          <div className="flex items-center gap-7 min-w-0">
            <a href={masterHomeHref} className="flex items-center gap-2.5 shrink-0 group">
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Technologies Logo"
                width={28}
                height={28}
                fetchPriority="high"
                decoding="async"
                className="size-7 object-contain shrink-0 transition-transform duration-200 group-hover:scale-105"
              />
              <span className="font-display font-bold text-[0.8125rem] tracking-[0.14em] text-white uppercase">
                SPARROWX
              </span>
            </a>

            <nav
              aria-label="Main Navigation"
              className="hidden md:flex items-center gap-6 text-[0.8125rem] text-zinc-400"
            >
              <a href={masterHomeHref} className="hover:text-white transition-colors">
                Home
              </a>
              <a href={platformsHref} className="hover:text-white transition-colors">
                Platforms
              </a>
              <a href="/docs" className="hover:text-white transition-colors">
                Docs
              </a>
              <a
                href="/story"
                aria-current="page"
                className="text-white font-medium inline-flex items-center gap-1.5"
              >
                <span>Our Story</span>
                <span className="size-1.5 rounded-full bg-rose-400" aria-hidden="true" />
              </a>
              <a href={contactHref} className="hover:text-white transition-colors">
                Contact
              </a>
            </nav>
          </div>

          {/* Right: Clean Action Bar */}
          <div className="flex items-center gap-2.5 shrink-0">
            <a
              href={masterHomeHref}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[2.125rem] rounded-md border border-white/[0.12] bg-[#0B0D14] hover:bg-[#131723] hover:border-white/[0.24] text-xs font-medium text-zinc-200 hover:text-white transition-colors"
            >
              <ArrowLeft className="size-3.5 text-[#93B4FF]" aria-hidden="true" />
              <span>Home</span>
            </a>
            <a
              href={platformsHref}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[2.125rem] rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-xs transition-colors"
            >
              <span>Explore Cloud</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>

            {/* Mobile Drawer Trigger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileMenuOpen}
              className="md:hidden size-9 rounded-md bg-[#0B0D14] border border-white/[0.14] text-white flex items-center justify-center cursor-pointer"
            >
              {mobileMenuOpen ? (
                <X className="size-4" aria-hidden="true" />
              ) : (
                <Menu className="size-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Clean Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-white/[0.08] bg-[#06070A]/98 backdrop-blur-xl px-4 py-4 space-y-2 text-xs font-mono">
            <a
              href={masterHomeHref}
              onClick={() => setMobileMenuOpen(false)}
              className="p-2.5 rounded-md bg-[#0A0C12] border border-white/[0.08] text-zinc-200 flex items-center justify-between"
            >
              <span>Home</span>
              <ArrowRight className="size-3.5 text-zinc-500" aria-hidden="true" />
            </a>
            <a
              href={platformsHref}
              onClick={() => setMobileMenuOpen(false)}
              className="p-2.5 rounded-md bg-[#0A0C12] border border-white/[0.08] text-zinc-200 flex items-center justify-between"
            >
              <span>12 Platforms</span>
              <ArrowRight className="size-3.5 text-zinc-500" aria-hidden="true" />
            </a>
            <a
              href="/docs"
              onClick={() => setMobileMenuOpen(false)}
              className="p-2.5 rounded-md bg-[#0A0C12] border border-white/[0.08] text-zinc-200 flex items-center justify-between"
            >
              <span>Documentation</span>
              <ArrowRight className="size-3.5 text-zinc-500" aria-hidden="true" />
            </a>
            <a
              href={contactHref}
              onClick={() => setMobileMenuOpen(false)}
              className="p-2.5 rounded-md bg-[#0A0C12] border border-white/[0.08] text-zinc-200 flex items-center justify-between"
            >
              <span>Contact Engineering</span>
              <ArrowRight className="size-3.5 text-zinc-500" aria-hidden="true" />
            </a>
          </div>
        )}
      </header>

      <main className="flex-1 relative z-10">
        {/* =================================================================
            HERO: 3:14 AM — MASTER LOGO EMBLEM + WARM AMBER-SAPPHIRE PORTAL
           ================================================================= */}
        <section
          ref={heroRef}
          id="origin"
          onPointerMove={handleHeroPointerMove}
          className="scroll-mt-14 relative bg-[#06070A]/80 border-b border-white/[0.08] overflow-hidden"
        >
          {/* Warm Pointer-Reactive Ambient Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-85 transition-opacity duration-300"
            style={{
              background:
                "radial-gradient(640px circle at var(--hx, 50%) var(--hy, 32%), rgba(245, 158, 11, 0.12), rgba(91, 135, 255, 0.08) 44%, transparent 72%)",
            }}
          />

          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] relative pt-14 sm:pt-20 pb-24 sm:pb-28 px-4 sm:px-8">
            {/* Warm Sunrise-Amber + Sapphire Breathing Aura */}
            <div
              aria-hidden="true"
              className="spx-warm-aura pointer-events-none absolute left-1/2 top-[28%] -translate-x-1/2 -translate-y-1/2 w-[min(780px,92vw)] h-[360px] rounded-full blur-[90px]"
              style={{
                background:
                  "radial-gradient(ellipse at center, rgba(245, 158, 11, 0.16) 0%, rgba(91, 135, 255, 0.18) 46%, transparent 74%)",
              }}
            />

            {/* Master Landing Dot-Matrix Sparrow Silhouette */}
            <DotMatrixSparrowBackdrop className="absolute inset-x-0 top-10 sm:top-14 mx-auto w-full max-w-[680px] h-[340px] opacity-80 pointer-events-none" />

            {/* Editorial Headline + Official Master Logo Emblem */}
            <div className="relative z-10 max-w-4xl mx-auto text-center space-y-6">
              <div className="flex flex-col items-center gap-4">
                <div className="size-16 sm:size-[4.5rem] rounded-2xl border border-white/[0.14] bg-[#080B13]/92 backdrop-blur-md flex items-center justify-center shadow-[0_12px_40px_rgba(91,135,255,0.22),0_0_24px_rgba(245,158,11,0.14)]">
                  <img
                    src="/sparrowx-logo.png"
                    alt="SparrowX Official Logo"
                    width={48}
                    height={48}
                    fetchPriority="high"
                    decoding="async"
                    className="size-10 sm:size-12 object-contain"
                  />
                </div>

                <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/[0.1] bg-[#090C14]/88 px-4 py-1.5 text-xs font-mono text-zinc-300 backdrop-blur-md">
                  <span className="text-[#FDE68A] font-semibold">03:14 AM</span>
                  <span className="text-zinc-600" aria-hidden="true">·</span>
                  <span>India · Singapore · Sydney</span>
                  <span className="text-zinc-600" aria-hidden="true">·</span>
                  <span className="text-rose-300">Built with Heart ❤️</span>
                </div>
              </div>

              <h1
                className="font-display font-bold tracking-[-0.035em] leading-[1.06] text-balance"
                style={{ fontSize: "clamp(2.15rem, 1.4rem + 3.1vw, 4.25rem)" }}
              >
                <span className="block text-white drop-shadow-[0_6px_30px_rgba(0,0,0,0.65)]">
                  Our Story: Built in the Dark,
                </span>
                <span className="block bg-gradient-to-r from-[#FDE68A] via-[#A5C0FF] to-[#5B87FF] bg-clip-text text-transparent">
                  Made for Builders Like You ❤️
                </span>
              </h1>
            </div>

            {/* 3:14 AM Opening Glass Card */}
            <div
              onPointerMove={handleCardPointerMove}
              style={{ "--spot-color": "rgba(245, 158, 11, 0.12)" } as React.CSSProperties}
              className="spx-reactive-card relative z-10 mt-10 sm:mt-12 max-w-3xl mx-auto rounded-2xl border border-white/[0.1] bg-[#080A11]/92 backdrop-blur-md p-6 sm:p-10 shadow-[0_24px_70px_rgba(0,0,0,0.65)]"
            >
              <div className="max-w-[65ch] mx-auto space-y-5 text-base sm:text-[1.0625rem] leading-[1.75] text-zinc-300 text-pretty break-words">
                <p className="text-zinc-100 font-medium">
                  It was 3:14 AM. The room was dead quiet except for the steady hum of cooling fans and the glow of a terminal screen reflecting off tired eyes.
                </p>
                <p>
                  Outside, everyone else was asleep. Inside, another configuration had just failed, another packet route was dropping under load, and there was no multi-million-dollar engineering team to call for backup. No venture capital cushion. No corporate safety net. Just one stubborn belief:{" "}
                  <strong className="text-white font-semibold">
                    reliable, secure infrastructure shouldn&apos;t belong only to people with massive budgets.
                  </strong>
                </p>
                <p className="text-zinc-100">
                  That night—and a hundred nights just like it—is where{" "}
                  <strong className="text-[#FDE68A] font-semibold">SparrowX</strong> was born. 🖤
                </p>
              </div>
            </div>

            {/* Matching Master Landing Warm-Sapphire Halftone Horizon */}
            <HalftoneHorizonArc
              warm
              className="absolute inset-x-0 bottom-0 h-[135px] sm:h-[185px] pointer-events-none"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[2px] bg-gradient-to-r from-transparent via-amber-300/75 via-50% to-transparent shadow-[0_0_24px_rgba(91,135,255,0.85)]"
            />
          </div>
        </section>

        {/* =================================================================
            ARCHITECTURAL STICKY LEFT-RAIL STORY CHAPTERS
           ================================================================= */}
        <section
          aria-label="SparrowX Story Chapters"
          className="border-b border-white/[0.08] bg-[#06070A]/88"
        >
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] grid grid-cols-1 lg:grid-cols-[220px_1fr]">
            {/* Sticky Left Chapter Rail (Matches SparrowxMasterLanding) */}
            <aside className="hidden lg:block border-r border-white/[0.08] bg-[#06070A]/75">
              <nav
                aria-label="Story Chapters"
                className="sticky top-24 px-5 py-8 space-y-1.5"
              >
                <div className="pb-2 mb-2 border-b border-white/[0.07] font-mono text-[0.6875rem] tracking-wider text-zinc-500 uppercase">
                  Chapters ❤️
                </div>
                {STORY_CHAPTERS.map((chapter) => {
                  const isActive = activeChapter === chapter.id;
                  return (
                    <a
                      key={chapter.id}
                      href={`#${chapter.id}`}
                      onClick={() => {
                        setActiveChapter(chapter.id);
                        setAmbientChapter(chapter.ambient);
                      }}
                      aria-current={isActive ? "location" : undefined}
                      className={`group flex items-center gap-3 py-2 text-[0.8125rem] transition-colors ${
                        isActive ? "text-white font-medium" : "text-zinc-500 hover:text-zinc-300"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`size-2 shrink-0 transition-all duration-200 ${
                          isActive
                            ? `rotate-45 rounded-[1px] ${chapter.dotClass}`
                            : "rounded-[1px] border border-zinc-700 group-hover:border-zinc-500 bg-transparent"
                        }`}
                      />
                      <span>{chapter.label}</span>
                    </a>
                  );
                })}
              </nav>
            </aside>

            {/* Mobile Horizontal Chapter Jump Bar */}
            <div className="lg:hidden border-b border-white/[0.08] px-4 py-3 flex items-center gap-2 overflow-x-auto no-scrollbar">
              {STORY_CHAPTERS.map((chapter) => {
                const isActive = activeChapter === chapter.id;
                return (
                  <a
                    key={chapter.id}
                    href={`#${chapter.id}`}
                    onClick={() => {
                      setActiveChapter(chapter.id);
                      setAmbientChapter(chapter.ambient);
                    }}
                    className={`shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-md border text-xs font-mono transition-colors ${
                      isActive
                        ? "border-white/25 bg-white/[0.07] text-white"
                        : "border-white/[0.08] bg-[#090B11] text-zinc-400"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${isActive ? chapter.dotClass : "bg-zinc-600"}`}
                    />
                    <span>{chapter.label}</span>
                  </a>
                );
              })}
            </div>

            {/* Right Story Content Column */}
            <div className="divide-y divide-white/[0.08]">
              {/* CHAPTER 1: THE FRUSTRATION THAT STARTED EVERYTHING */}
              <article
                id="frustration"
                className="spx-scroll-reveal scroll-mt-20 relative overflow-hidden px-5 sm:px-10 lg:px-14 py-14 sm:py-20"
              >
                <DotMatrixWash
                  tone="violet"
                  variant="radial"
                  className="absolute inset-y-0 right-0 w-1/2 opacity-40 pointer-events-none"
                />
                <div className="relative z-10 max-w-[65ch] space-y-6">
                  <div className="inline-flex items-center gap-2 font-mono text-xs text-violet-300">
                    <span className="size-1.5 rounded-full bg-violet-400" aria-hidden="true" />
                    <span>Chapter 01 · The Spark</span>
                  </div>

                  <h2
                    className="font-display font-bold tracking-[-0.03em] leading-[1.12] text-white text-balance"
                    style={{ fontSize: "clamp(1.625rem, 1.25rem + 1.5vw, 2.5rem)" }}
                  >
                    The Frustration That Started Everything
                  </h2>

                  <div className="space-y-5 text-base leading-[1.75] text-zinc-300 text-pretty break-words">
                    <p className="text-zinc-100 font-medium">
                      Before SparrowX was a company, it was a problem we lived through ourselves.
                    </p>
                    <p>
                      If you have ever tried to launch a game server, deploy an app, or host a project on a tight budget, you already know how the hosting industry treats small builders. You pay for resources that feel sluggish the moment real traffic hits. You get lured in by &ldquo;unlimited&rdquo; promises that quietly throttle you when you actually use them. You are forced to choose between high latency overseas or overpriced local hosting. And when something breaks at midnight, you are handed a ticket number and a copy-pasted reply from someone who has never touched a real server in their life.
                    </p>
                    <p>
                      We got tired of watching passionate developers, indie studios, and young creators give up on great ideas simply because the infrastructure underneath them was either overpriced or broken.
                    </p>
                    <p>
                      We kept asking a simple question:{" "}
                      <em className="text-[#FDE68A] not-italic font-medium">
                        What if someone built a cloud and server platform the way an engineer actually wants to use it—honest about every spec, obsessed with security, and priced so real people can afford to grow?
                      </em>
                    </p>
                    <p className="text-white font-medium">
                      Nobody around us was building that. So we decided to build it ourselves. ❤️‍🔥
                    </p>
                  </div>
                </div>
              </article>

              {/* CHAPTER 2: NO INVESTORS. NO SHORTCUTS. JUST HARD LESSONS. */}
              <article
                id="hard-lessons"
                className="spx-scroll-reveal scroll-mt-20 relative overflow-hidden px-5 sm:px-10 lg:px-14 py-14 sm:py-20 bg-[#07080D]/80"
              >
                <DotMatrixWash
                  tone="rose"
                  variant="diagonal"
                  className="absolute inset-0 opacity-40 pointer-events-none"
                />
                <div className="relative z-10 max-w-[65ch] space-y-6">
                  <div className="inline-flex items-center gap-2 font-mono text-xs text-rose-300">
                    <span className="size-1.5 rounded-full bg-rose-400" aria-hidden="true" />
                    <span>Chapter 02 · Earned in the Trenches</span>
                  </div>

                  <h2
                    className="font-display font-bold tracking-[-0.03em] leading-[1.12] text-white text-balance"
                    style={{ fontSize: "clamp(1.625rem, 1.25rem + 1.5vw, 2.5rem)" }}
                  >
                    No Investors. No Shortcuts. Just Hard Lessons.
                  </h2>

                  <div className="space-y-5 text-base leading-[1.75] text-zinc-300 text-pretty break-words">
                    <p>
                      People love stories where a startup raises millions overnight and moves into a glass office. Ours doesn&apos;t look anything like that.
                    </p>
                    <p>
                      SparrowX started from the ground up with zero outside funding—just every rupee we could save, long days of work, and nights spent tearing down and rebuilding Linux kernels, firewall rules, and network routes from scratch. While others saw a risky obsession, we saw a craft.
                    </p>
                    <p className="text-white font-semibold">
                      The early days were brutal.
                    </p>
                    <p>
                      There were weeks when everything that could go wrong did. Power fluctuations tested our battery backups. Routing bottlenecks forced us to rethink how packets travel across the Asia-Pacific corridor between{" "}
                      <strong className="text-white font-semibold">India, Singapore, and Sydney</strong>. Automated bots and DDoS floods hit our test nodes at the worst possible hours, teaching us cybersecurity not from a textbook, but in the trenches—packet by packet, rule by rule.
                    </p>
                  </div>

                  {/* Pull Quote */}
                  <blockquote
                    onPointerMove={handleCardPointerMove}
                    style={{ "--spot-color": "rgba(244, 63, 94, 0.14)" } as React.CSSProperties}
                    className="spx-reactive-card rounded-xl border border-rose-400/25 bg-[#090B12]/95 p-6 sm:p-7 relative overflow-hidden"
                  >
                    <div
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-amber-300 via-rose-400 to-[#5B87FF]"
                    />
                    <p className="pl-3 text-base sm:text-[1.0625rem] leading-[1.7] text-white font-medium text-pretty">
                      &ldquo;When you don&apos;t have a billion-dollar safety net, you can&apos;t afford to be lazy. Every single millisecond of latency, every firewall rule, and every hardware check has your personal name written on it.&rdquo; ❤️
                    </p>
                  </blockquote>

                  <p className="text-base leading-[1.75] text-zinc-300 text-pretty break-words">
                    Every failure forced us to become sharper. When a setup broke, we didn&apos;t patch over it—we stayed up until we understood{" "}
                    <em className="text-zinc-100">why</em> it broke and engineered it so it wouldn&apos;t happen again. Slowly, the late-night crashes turned into rock-solid uptime. High latency turned into clean, low-ping paths spanning{" "}
                    <strong className="text-white font-semibold">India, Singapore, and Sydney</strong>. Fragile setups turned into hardened, battle-tested infrastructure.
                  </p>
                </div>
              </article>

              {/* CHAPTER 3: WHY WE NAMED IT SPARROWX */}
              <article
                id="why-sparrowx"
                className="spx-scroll-reveal scroll-mt-20 relative overflow-hidden px-5 sm:px-10 lg:px-14 py-14 sm:py-20"
              >
                <DotMatrixWash
                  tone="blue"
                  variant="streaks"
                  className="absolute inset-y-0 right-0 w-2/3 opacity-40 pointer-events-none"
                />
                <div className="relative z-10 space-y-8">
                  <div className="max-w-[65ch] space-y-6">
                    <div className="inline-flex items-center gap-2 font-mono text-xs text-[#93B4FF]">
                      <span className="size-1.5 rounded-full bg-[#5B87FF]" aria-hidden="true" />
                      <span>Chapter 03 · The Name</span>
                    </div>

                    <h2
                      className="font-display font-bold tracking-[-0.03em] leading-[1.12] text-white text-balance"
                      style={{ fontSize: "clamp(1.625rem, 1.25rem + 1.5vw, 2.5rem)" }}
                    >
                      Why We Named It SparrowX 💙
                    </h2>

                    <div className="space-y-5 text-base leading-[1.75] text-zinc-300 text-pretty break-words">
                      <p>
                        People often ask why we chose a sparrow instead of an eagle, a lion, or a giant mythological beast.
                      </p>
                      <p>
                        Look at a sparrow. It isn&apos;t the biggest bird in the sky. It doesn&apos;t rely on sheer size to survive. Instead, it is{" "}
                        <strong className="text-white font-semibold">
                          fast, agile, sharp, and relentlessly resilient
                        </strong>
                        —able to adapt and thrive in environments where larger creatures struggle.
                      </p>
                      <p className="text-zinc-100 font-medium">
                        That is who we are, and that is who we build for.
                      </p>
                    </div>
                  </div>

                  {/* Architectural Two-Card Breakdown: Sparrow + X */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl">
                    <div
                      onPointerMove={handleCardPointerMove}
                      style={{ "--spot-color": "rgba(245, 158, 11, 0.14)" } as React.CSSProperties}
                      className="spx-reactive-card rounded-xl border border-white/[0.1] hover:border-amber-400/35 bg-[#090B11]/92 p-6 space-y-2.5 transition-colors"
                    >
                      <div className="font-mono text-xs text-[#FDE68A] font-semibold">
                        SPARROW · AGILITY &amp; GRIT 🤍
                      </div>
                      <p className="text-sm leading-[1.65] text-zinc-300 text-pretty">
                        Fast, agile, sharp, and relentlessly resilient—engineered to thrive under pressure without bloated enterprise weight.
                      </p>
                    </div>

                    <div
                      onPointerMove={handleCardPointerMove}
                      style={{ "--spot-color": "rgba(91, 135, 255, 0.16)" } as React.CSSProperties}
                      className="spx-reactive-card rounded-xl border border-white/[0.1] hover:border-[#5B87FF]/45 bg-[#090B11]/92 p-6 space-y-2.5 transition-colors"
                    >
                      <div className="font-mono text-xs text-[#93B4FF] font-semibold">
                        THE X · THE MULTIPLIER 💙
                      </div>
                      <p className="text-sm leading-[1.65] text-zinc-300 text-pretty">
                        The <strong className="text-white font-semibold">X</strong> stands for the multiplier: taking lean, independent engineering and turning it into enterprise-grade performance, network-level protection, and raw compute power that punches far above its weight.
                      </p>
                    </div>
                  </div>
                </div>
              </article>

              {/* CHAPTER 4: WHAT WE ARE TRYING TO DO TODAY (FOUR PROMISES) */}
              <article
                id="promises"
                className="spx-scroll-reveal scroll-mt-20 relative overflow-hidden px-5 sm:px-10 lg:px-14 py-14 sm:py-20 bg-[#07090F]/82"
              >
                <DotMatrixWash
                  tone="emerald"
                  variant="orbit"
                  className="absolute inset-0 opacity-35 pointer-events-none"
                />
                <div className="relative z-10 space-y-8">
                  <div className="max-w-[65ch] space-y-4">
                    <div className="inline-flex items-center gap-2 font-mono text-xs text-emerald-300">
                      <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                      <span>Chapter 04 · Our Four Promises</span>
                    </div>

                    <h2
                      className="font-display font-bold tracking-[-0.03em] leading-[1.12] text-white text-balance"
                      style={{ fontSize: "clamp(1.625rem, 1.25rem + 1.5vw, 2.5rem)" }}
                    >
                      What We Are Trying to Do Today
                    </h2>

                    <p className="text-base leading-[1.75] text-zinc-300 text-pretty">
                      We aren&apos;t trying to be the biggest cloud provider on earth. We are trying to be the{" "}
                      <strong className="text-white font-semibold">
                        most honest one you ever deploy on
                      </strong>
                      . Every decision at SparrowX comes back to four promises we refuse to break:
                    </p>
                  </div>

                  {/* 2x2 Reactive Bento Promise Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {PROMISES.map((promise, index) => {
                      const Icon = promise.icon;
                      return (
                        <div
                          key={promise.title}
                          onPointerMove={handleCardPointerMove}
                          style={{ "--spot-color": promise.spotColor } as React.CSSProperties}
                          className={`spx-reactive-card rounded-xl border border-white/[0.1] ${promise.accentBorder} bg-[#090B11]/92 p-6 space-y-3.5 transition-all duration-200 hover:-translate-y-0.5`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className={`inline-flex items-center gap-2 font-mono text-xs font-semibold ${promise.accentText}`}>
                              <Icon className="size-4 shrink-0" aria-hidden="true" />
                              <span>Promise 0{index + 1}</span>
                            </div>
                            <span className="text-base leading-none" aria-hidden="true">
                              {promise.heart}
                            </span>
                          </div>

                          <h3 className="font-display text-lg font-bold text-white tracking-tight text-balance">
                            {promise.title}
                          </h3>

                          <p className="text-sm leading-[1.7] text-zinc-300 text-pretty break-words">
                            {promise.body}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </article>

              {/* CHAPTER 5: THIS IS ONLY THE BEGINNING */}
              <article
                id="beginning"
                className="spx-scroll-reveal scroll-mt-20 relative overflow-hidden px-5 sm:px-10 lg:px-14 py-16 sm:py-24"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(680px,92vw)] h-[320px] rounded-full blur-[95px]"
                  style={{
                    background:
                      "radial-gradient(ellipse at center, rgba(244, 63, 94, 0.12) 0%, rgba(245, 158, 11, 0.11) 42%, rgba(91, 135, 255, 0.14) 75%, transparent 100%)",
                  }}
                />

                <div className="relative z-10 rounded-2xl border border-white/[0.12] bg-[#080A11]/94 p-6 sm:p-10 lg:p-12 space-y-8 shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
                  <div className="max-w-[65ch] space-y-5">
                    <div className="inline-flex items-center gap-2 font-mono text-xs text-rose-300">
                      <span className="size-1.5 rounded-full bg-rose-400" aria-hidden="true" />
                      <span>Chapter 05 · Forward Together ❤️</span>
                    </div>

                    <h2
                      className="font-display font-bold tracking-[-0.03em] leading-[1.1] text-balance"
                      style={{ fontSize: "clamp(1.75rem, 1.3rem + 1.8vw, 2.75rem)" }}
                    >
                      <span className="text-white">This Is Only </span>
                      <span className="bg-gradient-to-r from-[#FDE68A] via-[#A5C0FF] to-[#5B87FF] bg-clip-text text-transparent">
                        the Beginning
                      </span>
                    </h2>

                    <div className="space-y-4 text-base leading-[1.75] text-zinc-300 text-pretty break-words">
                      <p>
                        SparrowX is still growing, still learning, and still driven by the exact same hunger that kept us awake at 3:14 AM when this was nothing more than a dream on a dark screen.
                      </p>
                      <p>
                        Whether you are launching your very first server, hosting a community of hundreds of players, or scaling a business across{" "}
                        <strong className="text-white font-semibold">
                          India, Singapore, and Sydney
                        </strong>
                        , you shouldn&apos;t have to fight your hosting provider just to build something great.
                      </p>
                      <p className="text-white font-semibold text-lg">
                        Come build with us. Let&apos;s make something unstoppable together. ❤️
                      </p>
                    </div>
                  </div>

                  {/* Founder Sign-Off with Master Logo Seal + Action Bar */}
                  <div className="pt-6 border-t border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                    <div className="flex items-center gap-3.5">
                      <div className="size-11 rounded-xl border border-white/[0.12] bg-[#0B0E17] flex items-center justify-center shrink-0">
                        <img
                          src="/sparrowx-logo.png"
                          alt="SparrowX Logo"
                          width={28}
                          height={28}
                          loading="lazy"
                          decoding="async"
                          className="size-7 object-contain"
                        />
                      </div>
                      <div className="space-y-0.5">
                        <div className="font-display text-base font-bold text-white">
                          — Founder, SparrowX Technologies ❤️
                        </div>
                        <div className="font-mono text-xs text-zinc-400">
                          Built in the dark · India, Singapore &amp; Sydney APAC
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <a
                        href={platformsHref}
                        className="group px-5 py-2.5 min-h-[2.625rem] rounded-xl bg-gradient-to-r from-[#FFF7ED] via-[#FFFFFF] to-[#EFF6FF] hover:from-white hover:to-white text-[#06070A] font-bold text-xs sm:text-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_34px_-6px_rgba(251,191,36,0.4)] inline-flex items-center gap-2"
                      >
                        <span>Explore All Platforms</span>
                        <ArrowRight
                          className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </a>
                      <a
                        href={buildProductHref("infra")}
                        className="px-4 py-2.5 min-h-[2.625rem] rounded-xl border border-white/[0.14] bg-[#0B0E17] hover:bg-[#131828] hover:border-amber-300/40 text-xs sm:text-sm font-semibold text-zinc-100 hover:text-white transition-colors inline-flex items-center gap-1.5"
                      >
                        <span>Cloud Infra</span>
                        <ArrowUpRight className="size-3.5 text-[#FDE68A]" aria-hidden="true" />
                      </a>
                      <a
                        href={buildProductHref("db")}
                        className="px-4 py-2.5 min-h-[2.625rem] rounded-xl border border-white/[0.14] bg-[#0B0E17] hover:bg-[#131828] hover:border-[#5B87FF]/45 text-xs sm:text-sm font-semibold text-zinc-100 hover:text-white transition-colors inline-flex items-center gap-1.5"
                      >
                        <span>Cloud DB</span>
                        <ArrowUpRight className="size-3.5 text-[#93B4FF]" aria-hidden="true" />
                      </a>
                    </div>
                  </div>

                  {/* Direct Human Support Channels (Discord + WhatsApp) */}
                  <div className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-xs font-mono text-zinc-400">
                      Want to talk directly to the engineers who built SparrowX?
                    </p>
                    <SupportChannelButtons
                      compact
                      whatsappMessage="Hi SparrowX team! I just read your story and would love to talk about building with SparrowX."
                      discordLabel="Join Discord"
                      whatsappLabel="Chat on WhatsApp"
                    />
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>
      </main>

      <SparrowxFooter />
    </div>
  );
}
