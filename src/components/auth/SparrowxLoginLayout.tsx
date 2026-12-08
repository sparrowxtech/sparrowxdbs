import React from "react";
import { ArrowLeft, CheckCircle2, Globe, MessageSquare, ShieldCheck } from "lucide-react";
import { RowieMascot3D, type RowiePose } from "@/components/mascot/RowieMascot3D";
import { openRowieSupportAssistant } from "@/components/mascot/RowieSupportAssistant";

function resolveLoginRowiePose(profileId: LoginServiceProfile["id"]): RowiePose {
  switch (profileId) {
    case "deploy":
      return "deploy";
    case "db":
    case "gateway":
    case "keys":
      return "coding";
    case "shield":
    case "dpdp":
    case "drop":
      return "victory";
    case "infra":
    case "ai":
    case "agents":
      return "analyzing";
    default:
      return "greeting";
  }
}
import { SparrowxAmbientBackdrop } from "@/components/landing/SparrowxAmbientBackdrop";
import {
  DotGridMiniIcon,
  DotMatrixSparrowBackdrop,
  HalftoneHorizonArc,
} from "@/components/landing/DotMatrixArt";
import type { LoginServiceProfile } from "@/lib/login-service-profiles";

interface SparrowxLoginLayoutProps {
  profile: LoginServiceProfile;
  /** Optional custom action on the top-right or back link override */
  backAction?: React.ReactNode;
  /** Optional extra banner/note rendered underneath the left service highlights */
  leftFooterNote?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Shared Master-Page-themed authentication shell for all SparrowX login views.
 * - Reuses the exact Master Page background (`SparrowxAmbientBackdrop`, warm sunrise-amber
 *   + sapphire breathing aura, `DotMatrixSparrowBackdrop`, and `HalftoneHorizonArc`).
 * - Always displays the official SparrowX logo + target service emblem.
 * - Left column clearly explains what service the user is signing into; right column renders the auth card.
 */
export function SparrowxLoginLayout({
  profile,
  backAction,
  leftFooterNote,
  children,
}: SparrowxLoginLayoutProps) {
  return (
    <div
      data-spx-login-shell="master-backdrop"
      className="min-h-screen bg-[#06070A] text-[#F4F6FA] font-sans antialiased selection:bg-[#5B87FF]/35 selection:text-white flex flex-col relative overflow-x-clip"
    >
      {/* Master Page Live Obsidian Dot-Matrix, Fiber Data Packets & Outer Telemetry Rails */}
      <SparrowxAmbientBackdrop activeChapter="hero" />

      {/* Master Page Warm Sunrise-Amber + Sapphire Breathing Aura */}
      <div
        aria-hidden="true"
        className="spx-warm-aura pointer-events-none fixed left-1/2 top-[28%] -translate-x-1/2 -translate-y-1/2 w-[min(860px,95vw)] h-[420px] rounded-full blur-[95px] z-0"
        style={{
          background:
            "radial-gradient(ellipse at center, rgba(245, 158, 11, 0.16) 0%, rgba(91, 135, 255, 0.18) 46%, transparent 74%)",
        }}
      />

      {/* Master Page Signature Dot-Matrix Soaring Sparrow Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-16 mx-auto w-full max-w-[760px] h-[400px] opacity-75 z-0"
      >
        <DotMatrixSparrowBackdrop className="w-full h-full" />
      </div>

      {/* Subtle Halftone Planetary Horizon Arc along the Bottom */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 h-44 opacity-55 z-0 overflow-hidden"
      >
        <HalftoneHorizonArc warm compact className="w-full h-full" />
      </div>

      {/* Top Architectural Header Bar (Matches Master Page Header) */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#06070A]/80 backdrop-blur-md">
        <div className="max-w-[1280px] mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-x border-white/[0.08]">
          <div className="flex items-center gap-3 min-w-0">
            <a href="/" className="flex items-center gap-2.5 shrink-0 group">
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Technologies Logo"
                width={28}
                height={28}
                fetchPriority="high"
                decoding="async"
                className="size-7 object-contain shrink-0 transition-transform duration-200 group-hover:scale-105 drop-shadow-[0_2px_10px_rgba(255,255,255,0.2)]"
              />
              <span className="font-display font-bold text-[13px] tracking-[0.14em] text-white uppercase">
                SPARROWX
              </span>
            </a>

            <span className="hidden sm:inline-block text-zinc-700" aria-hidden="true">
              /
            </span>

            <a
              href={profile.homeHref}
              className="hidden sm:inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] px-2.5 py-1 text-xs text-zinc-200 transition-colors truncate"
            >
              <img
                src={profile.logoSrc}
                alt=""
                aria-hidden="true"
                width={16}
                height={16}
                className="size-4 rounded object-contain shrink-0"
              />
              <span className="font-medium truncate">{profile.shortLabel}</span>
            </a>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {backAction ?? (
              <a
                href={profile.homeHref}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:text-white transition-colors"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                <span>Back to {profile.shortLabel}</span>
              </a>
            )}

            <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
              <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              <span>SparrowX APAC Edge</span>
            </span>
          </div>
        </div>
      </header>

      {/* Main Two-Column Content: Left explains the service, Right renders the Auth Card */}
      <main
        id="main-content"
        className="relative z-10 flex-1 w-full max-w-[1280px] mx-auto border-x border-white/[0.08] flex items-center"
      >
        <div className="w-full max-w-6xl mx-auto px-4 sm:px-8 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* LEFT COLUMN: Service Identity & What They Are Signing In For */}
          <section
            aria-label={`About ${profile.title}`}
            className="lg:col-span-6 space-y-6 text-left"
          >
            {/* Official Service Logo Tile + Badge */}
            <div className="flex items-center gap-4">
              <div className="relative size-14 sm:size-16 rounded-2xl border border-white/[0.14] bg-[#0B0E16]/90 p-2.5 grid place-items-center shadow-[0_12px_36px_rgba(0,0,0,0.65)] shrink-0">
                <img
                  src={profile.logoSrc}
                  alt={profile.logoAlt}
                  width={48}
                  height={48}
                  className="size-10 sm:size-11 object-contain drop-shadow-[0_4px_14px_rgba(255,255,255,0.22)]"
                />
              </div>

              <div className="space-y-1.5 min-w-0">
                <div className="inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.05] px-2.5 py-0.5 text-[10px] font-mono uppercase tracking-[0.14em] text-amber-200/95">
                  <DotGridMiniIcon tone="amber" className="size-2.5" />
                  <span>{profile.badge}</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-mono text-zinc-400">
                  <Globe className="size-3.5 text-[#93B4FF] shrink-0" aria-hidden="true" />
                  <span className="truncate">{profile.domain}</span>
                </div>
              </div>
            </div>

            {/* Clear Explanation of What Service They Are Logging Into */}
            <div className="space-y-3">
              <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#93B4FF]">
                Signing in to
              </p>
              <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] leading-[1.08] text-balance">
                <span className="text-white">{profile.title.split(" ")[0]} </span>
                <span className="bg-gradient-to-r from-[#FDE68A] via-[#A5C0FF] to-[#5B87FF] bg-clip-text text-transparent">
                  {profile.title.split(" ").slice(1).join(" ") || "Cloud"}
                </span>
              </h1>
              <p className="text-sm sm:text-[15px] text-zinc-300 leading-relaxed max-w-xl">
                {profile.tagline}
              </p>
            </div>

            {/* 3 Service-Specific Highlights */}
            <div className="space-y-2.5 pt-1">
              {profile.highlights.map((item) => (
                <div
                  key={item.title}
                  className="flex items-start gap-3 rounded-xl border border-white/[0.08] bg-[#0A0D14]/75 backdrop-blur-md px-4 py-3"
                >
                  <CheckCircle2
                    className="size-4 text-emerald-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[13px] font-semibold text-white">{item.title}</div>
                    <div className="text-xs text-zinc-400 leading-relaxed">{item.detail}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Rowie Mascot Greeting & Service Talk */}
            <div className="flex items-center gap-4 rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#0D111C]/90 via-[#090C14]/90 to-[#0E1424]/90 p-4 shadow-[0_12px_36px_rgba(0,0,0,0.45)]">
              <div className="shrink-0">
                <RowieMascot3D pose={resolveLoginRowiePose(profile.id)} size="md" />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.14em] text-amber-300">
                  <span>Hi, I&apos;m Rowie · SparrowX Engineer</span>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Signing in unlocks <strong className="text-white">{profile.title}</strong> with one
                  SparrowX SSO session, unified SparrowX Coins (1 Coin = ₹1), and 24/7 live setup help.
                  Tip: {profile.highlights[0]?.detail}
                </p>
                <button
                  type="button"
                  onClick={() => openRowieSupportAssistant(`Tell me about ${profile.title}`)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 hover:bg-amber-400/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition-colors cursor-pointer"
                >
                  <MessageSquare className="size-3" aria-hidden="true" />
                  <span>Ask Rowie about {profile.shortLabel}</span>
                </button>
              </div>
            </div>

            {leftFooterNote}

            {/* Unified SSO Trust Strip */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-[11px] font-mono text-zinc-400">
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <ShieldCheck className="size-3.5 text-emerald-400" aria-hidden="true" />
                <span>One SparrowX SSO Account</span>
              </span>
              <span className="text-zinc-600" aria-hidden="true">
                ·
              </span>
              <span>Valid across *.sparrowx.net</span>
            </div>
          </section>

          {/* RIGHT COLUMN: Sign-In Card */}
          <div className="lg:col-span-6 w-full flex justify-center lg:justify-end">
            <div className="w-full max-w-md">{children}</div>
          </div>
        </div>
      </main>

      {/* Architectural Footer */}
      <footer className="relative z-20 border-t border-white/[0.08] bg-[#06070A]/80 backdrop-blur-md">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-3.5 border-x border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
          <div className="flex items-center gap-2">
            <img
              src="/sparrowx-logo.png"
              alt=""
              aria-hidden="true"
              width={16}
              height={16}
              className="size-4 object-contain opacity-85"
            />
            <span>© {new Date().getFullYear()} SparrowX Technologies</span>
          </div>
          <span className="font-mono text-zinc-400">HttpOnly SSO · *.sparrowx.net</span>
        </div>
      </footer>
    </div>
  );
}
