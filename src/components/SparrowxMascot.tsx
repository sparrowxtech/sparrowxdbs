import React from "react";
import { BookOpen, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { SupportChannelButtons } from "@/components/support/SupportChannelButtons";

export const SPARROWX_MASCOT_SRC = "/images/sparrowx-mascot.png";

export interface SparrowxMascotAvatarProps {
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
  showOnlineDot?: boolean;
  decorative?: boolean;
  alt?: string;
}

const SIZE_MAP: Record<NonNullable<SparrowxMascotAvatarProps["size"]>, { box: string; px: number }> = {
  sm: { box: "size-9", px: 36 },
  md: { box: "size-12", px: 48 },
  lg: { box: "size-16", px: 64 },
  xl: { box: "size-24", px: 96 },
};

/**
 * Official SparrowX Brand Mascot — the Sparrow Engineer with headset, server rack backpack, wrench & screwdriver.
 */
export function SparrowxMascotAvatar({
  size = "md",
  className,
  showOnlineDot = false,
  decorative = false,
  alt = "SparrowX Support & Engineering Mascot",
}: SparrowxMascotAvatarProps) {
  const cfg = SIZE_MAP[size];
  return (
    <div className={cn("relative inline-flex shrink-0 items-center justify-center select-none", cfg.box, className)}>
      <img
        src={SPARROWX_MASCOT_SRC}
        alt={decorative ? "" : alt}
        aria-hidden={decorative ? "true" : undefined}
        width={cfg.px}
        height={cfg.px}
        decoding="async"
        className="w-full h-full object-contain drop-shadow-[0_6px_18px_rgba(251,191,36,0.25)]"
      />
      {showOnlineDot && (
        <span className="absolute -right-0.5 -bottom-0.5 flex size-3">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex size-3 rounded-full bg-emerald-400 ring-2 ring-[#07090F]" />
        </span>
      )}
    </div>
  );
}

export interface ServiceExplanationInfo {
  title: string;
  badge: string;
  explanation: string;
  coinsNote: string;
  docsHref: string;
}

export function resolveServiceExplanation(contextKey?: string): ServiceExplanationInfo {
  const key = (contextKey || "").toLowerCase();
  if (key.includes("infra")) {
    return {
      title: "SparrowX Cloud Infra Guide",
      badge: "Automated KVM · APAC",
      explanation:
        "Pick Intel Xeon Gold or AMD Ryzen 9 9950X, choose your OS, and check out with SparrowX Coins, UPI QR, or USDT — our hypervisor clones your template, assigns a dedicated public IPv4, resizes NVMe storage, and boots automatically.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Instant VPS & VDS checkout and renewals supported.",
      docsHref: "/docs/infra",
    };
  }
  if (key.includes("db") || key.includes("database")) {
    return {
      title: "SparrowX Cloud DB Guide",
      badge: "PostgreSQL 16 + pgvector",
      explanation:
        "Provision isolated PostgreSQL 16 databases with pgvector AI search, instant PostgREST endpoints, live SQL Studio, and automated backups.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Upgrade or renew DB tiers directly with SparrowX Coins.",
      docsHref: "/docs/db",
    };
  }
  if (key.includes("shield") || key.includes("sec")) {
    return {
      title: "SparrowX Shield & SOC Guide",
      badge: "Edge L7 WAF · SIEM",
      explanation:
        "Protect domains and APIs with Edge L7 WAF rules, AI prompt-injection guardrails, and live SOC incident triage.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Pay for Shield WAF plans with your unified Coins balance.",
      docsHref: "/docs/shield",
    };
  }
  if (key.includes("game")) {
    return {
      title: "SparrowX Game Hosting Guide",
      badge: "NVMe Game Nodes · L4 DDoS",
      explanation:
        "Deploy Minecraft, FiveM, Rust, CS2, Palworld, ARK, or Valheim servers in 60 seconds with 1-click Panel Auto-Login and L4 DDoS scrubbing.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Instant server creation & renewals from your Coins wallet.",
      docsHref: "/docs/game",
    };
  }
  if (key.includes("deploy")) {
    return {
      title: "SparrowX Deploy PaaS Guide",
      badge: "Git-to-Edge CI/CD",
      explanation:
        "Connect GitHub or any Git repo for zero-downtime Docker & framework builds, automatic TLS certificates, and custom domains.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Scale Deploy compute tiers using SparrowX Coins.",
      docsHref: "/docs",
    };
  }
  if (key.includes("ai") || key.includes("agent")) {
    return {
      title: "SparrowX AI & Agents Guide",
      badge: "SparrowX AI Carbon",
      explanation:
        "Run low-latency SparrowX AI Carbon inference, embeddings, and autonomous tool-calling agents with unified API keys.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Fund AI & Agent workloads from one SparrowX Coins wallet.",
      docsHref: "/docs",
    };
  }
  if (key.includes("dpdp")) {
    return {
      title: "SparrowX DPDP Compliance Guide",
      badge: "India DPDP Act 2023",
      explanation:
        "Automate multilingual consent banners, immutable audit logs, data principal DSAR workflows, and breach readiness.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Activate DPDP compliance plans with SparrowX Coins.",
      docsHref: "/docs",
    };
  }
  if (key.includes("drop") || key.includes("file")) {
    return {
      title: "SparrowX Drop Vault Guide",
      badge: "Encrypted NVMe Sharing",
      explanation:
        "Upload and share encrypted files with password protection, expiry controls, and direct high-speed NVMe download links.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Unlock Pro Vault storage quotas with SparrowX Coins.",
      docsHref: "/docs/drop",
    };
  }
  if (key.includes("key") || key.includes("password")) {
    return {
      title: "SparrowX Keys Guide",
      badge: "Zero-Knowledge Crypto",
      explanation:
        "Generate high-entropy passwords, EFF Diceware passphrases, JWT secrets, and salts 100% client-side via WebCrypto.",
      coinsNote: "100% free client-side utility · Part of your unified SparrowX account.",
      docsHref: "/docs/keys",
    };
  }
  if (key.includes("api") || key.includes("gateway")) {
    return {
      title: "SparrowX API Gateway Guide",
      badge: "Unified REST & Webhooks",
      explanation:
        "Manage scoped API keys, rate limits, PostgREST data endpoints, and HMAC-signed webhooks from one developer console.",
      coinsNote: "1 SparrowX Coin = ₹1 INR · Upgrade API throughput tiers using SparrowX Coins.",
      docsHref: "/docs/api",
    };
  }
  return {
    title: "Hi! I'm your SparrowX Engineer",
    badge: "24/7 Support & Architecture Guide",
    explanation:
      "One SparrowX account connects Cloud Infra VPS/VDS, Cloud DB, Deploy PaaS, Shield WAF, NetSec DDoS, Game Hosting, AI Carbon, and Agents.",
    coinsNote: "1 SparrowX Coin = ₹1.00 INR · Universal balance accepted across every SparrowX service.",
    docsHref: "/docs",
  };
}

export interface SparrowxMascotGuideCardProps {
  title?: string;
  badge?: string;
  explanation?: string;
  coinsNote?: string;
  docsHref?: string;
  serviceContext?: string;
  showSupportButtons?: boolean;
  whatsappMessage?: string;
  compact?: boolean;
  onTopUpCoins?: (() => void) | undefined;
  className?: string;
  children?: React.ReactNode;
}

/**
 * Official SparrowX Mascot Explanation & Support Callout Card.
 * Used across service pages, configurators, docs, and dashboards to explain how things work and offer instant help.
 */
export function SparrowxMascotGuideCard({
  title,
  badge,
  explanation,
  coinsNote,
  docsHref,
  serviceContext,
  showSupportButtons = true,
  whatsappMessage,
  compact = false,
  onTopUpCoins,
  className,
  children,
}: SparrowxMascotGuideCardProps) {
  const defaults = resolveServiceExplanation(serviceContext);
  const resolvedTitle = title ?? defaults.title;
  const resolvedBadge = badge ?? defaults.badge;
  const resolvedExplanation = explanation ?? defaults.explanation;
  const resolvedCoinsNote = coinsNote ?? defaults.coinsNote;
  const resolvedDocsHref = docsHref ?? defaults.docsHref;

  return (
    <div
      data-testid="sparrowx-mascot-guide"
      className={cn(
        "relative overflow-hidden rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#0B0F1A] via-[#090C14] to-[#0E1220] text-white shadow-[0_18px_50px_rgba(0,0,0,0.6)]",
        compact ? "p-4 sm:p-5" : "p-5 sm:p-6",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-amber-400/10 blur-3xl"
      />
      <div className="relative flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-5">
        <div className="rounded-2xl border border-amber-400/25 bg-[#06080E]/90 p-2 shadow-inner shrink-0">
          <SparrowxMascotAvatar size={compact ? "lg" : "xl"} showOnlineDot />
        </div>

        <div className="flex-1 min-w-0 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider text-amber-200">
              <Sparkles className="size-3 text-amber-300" aria-hidden="true" />
              <span>{resolvedBadge}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#9EB2FF]/30 bg-[#8B9CFF]/12 px-2.5 py-0.5 text-[10px] font-mono font-semibold text-[#C7D2FE]">
              <SparrowxCoinIcon className="size-3.5" size={14} lowPriority />
              <span>{resolvedCoinsNote}</span>
            </span>
          </div>

          <h3 className={cn("font-bold tracking-tight text-white", compact ? "text-base sm:text-lg" : "text-lg sm:text-xl")}>
            {resolvedTitle}
          </h3>
          <p className="text-xs sm:text-sm leading-relaxed text-zinc-300 max-w-3xl">
            {resolvedExplanation}
          </p>

          {children}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {onTopUpCoins && (
              <button
                type="button"
                onClick={onTopUpCoins}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#A5B4FC]/40 bg-[#8B9CFF]/18 hover:bg-[#8B9CFF]/30 px-3.5 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <SparrowxCoinIcon className="size-4" size={16} lowPriority />
                <span>Top Up / Use SparrowX Coins</span>
              </button>
            )}
            {resolvedDocsHref && (
              <a
                href={resolvedDocsHref}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:text-white transition-colors"
              >
                <BookOpen className="size-3.5 text-sky-300" aria-hidden="true" />
                <span>Read Step-by-Step Guide</span>
              </a>
            )}
            {showSupportButtons && (
              <SupportChannelButtons
                size="sm"
                compact
                whatsappMessage={
                  whatsappMessage || `Hi SparrowX Engineer! I need help with ${resolvedTitle}.`
                }
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
