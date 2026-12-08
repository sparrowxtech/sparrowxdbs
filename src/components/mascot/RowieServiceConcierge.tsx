import React, { useState } from "react";
import { ArrowRight, CheckCircle2, Lightbulb, MessageSquare, Sparkles } from "lucide-react";
import { RowieMascot3D, type RowiePose } from "@/components/mascot/RowieMascot3D";
import { openRowieSupportAssistant } from "@/components/mascot/RowieSupportAssistant";

export interface RowieConciergeTopic {
  id: string;
  label: string;
  pose: RowiePose;
  headline: string;
  talk: string;
  suggestions: readonly string[];
  href: string;
  ctaLabel: string;
  askPrompt: string;
}

const DEFAULT_TOPIC: RowieConciergeTopic = {
  id: "infra",
  label: "Cloud Infra (VPS/VDS)",
  pose: "analyzing",
  headline: "Dedicated NVMe KVM VPS & VDS across APAC",
  talk: "I monitor your hypervisor health, network routing, and RDP/SSH connectivity 24/7. Pick your CPU architecture and I'll keep your node tuned.",
  suggestions: [
    "Choose Singapore for the lowest latency from India & Southeast Asia.",
    "Pick AMD Ryzen 9 9950X for high single-thread speed, or Intel Xeon Gold for heavy multi-core workloads.",
    "Use 1:1 SparrowX Coins (1 Coin = ₹1) for instant provisioning and renewals.",
  ],
  href: "/infra",
  ctaLabel: "Explore Cloud Infra",
  askPrompt: "Which Cloud Infra VPS or VDS plan should I pick for low latency in India?",
};

export const ROWIE_CONCIERGE_TOPICS: readonly RowieConciergeTopic[] = [
  DEFAULT_TOPIC,
  {
    id: "deploy",
    label: "Deploy PaaS",
    pose: "deploy",
    headline: "Push GitHub repos straight to global edge",
    talk: "Ready for liftoff! Connect your Git repository or Dockerfile and I'll handle builds, zero-downtime rollouts, and automatic TLS certificates.",
    suggestions: [
      "Start with a Next.js, Vite, or FastAPI template to go live in under 60 seconds.",
      "Bind your custom domain right after first deploy for automatic HTTPS.",
      "Pair Deploy PaaS with SparrowX Cloud DB over private low-latency networking.",
    ],
    href: "/deploy",
    ctaLabel: "Open Deploy PaaS",
    askPrompt: "How do I deploy my GitHub repository with custom domain and SSL on Deploy PaaS?",
  },
  {
    id: "db",
    label: "Cloud DB",
    pose: "coding",
    headline: "Managed PostgreSQL 16 + pgvector & SQL Studio",
    talk: "I'm right here at the keyboard! Provision isolated Postgres clusters with built-in AI vector search, PostgREST APIs, and live Realtime streams.",
    suggestions: [
      "Enable pgvector from day one if you are building AI search or RAG apps.",
      "Use the built-in SQL Studio to inspect tables and run queries without extra tools.",
      "Schedule automated snapshots before running major schema migrations.",
    ],
    href: "/db",
    ctaLabel: "Launch Cloud DB",
    askPrompt: "How does SparrowX Cloud DB with PostgreSQL 16 and pgvector work?",
  },
  {
    id: "shield",
    label: "Shield WAF",
    pose: "victory",
    headline: "Always-on L7 WAF, DDoS & AI Guardrails",
    talk: "All shields up! I protect your domains, APIs, and LLM endpoints from volumetric floods, bot scraping, and prompt-injection attacks.",
    suggestions: [
      "Run a quick Edge Check on your domain to verify DNS & WAF protection.",
      "Enable Under-Attack scrubbing rules before traffic spikes or launches.",
      "Use DPDP compliance tools if you serve users in India.",
    ],
    href: "/shield",
    ctaLabel: "Open Shield WAF",
    askPrompt: "How do I protect my website and API from DDoS attacks with SparrowX Shield?",
  },
  {
    id: "game",
    label: "Game Hosting",
    pose: "greeting",
    headline: "321+ Game & Bot Eggs with 1-Click Auto-Fix",
    talk: "Hey player! From Minecraft & FiveM to Rust, CS2, and Discord bots — I deploy your server in 60 seconds and auto-repair crashes when they happen.",
    suggestions: [
      "Start with the 5-tier smart sizing guide so you never overpay for unused RAM.",
      "Use Game Diagnostics Auto-Fix if a modpack or plugin fails on boot.",
      "Top up SparrowX Coins once to renew both game servers and VPS nodes.",
    ],
    href: "/game",
    ctaLabel: "Launch Game Server",
    askPrompt: "Which game server plan is best for Minecraft or FiveM with low ping?",
  },
  {
    id: "ai",
    label: "AI & Agents",
    pose: "analyzing",
    headline: "SparrowX AI Carbon & Autonomous Agents",
    talk: "Build and run low-latency AI inference, embeddings, and webhook-driven autonomous agents from one unified developer console.",
    suggestions: [
      "Test your prompts in the AI Guardrail Sandbox before going to production.",
      "Trigger autonomous agents via scoped API keys and signed webhooks.",
      "Fund all AI & Agent usage from your shared SparrowX Coins balance.",
    ],
    href: "/ai",
    ctaLabel: "Open AI & Agents",
    askPrompt: "How do I run AI inference and autonomous agents on SparrowX?",
  },
];

export function RowieServiceConcierge({ className = "" }: { className?: string }) {
  const [activeId, setActiveId] = useState<string>(DEFAULT_TOPIC.id);
  const topic =
    ROWIE_CONCIERGE_TOPICS.find((t) => t.id === activeId) ?? DEFAULT_TOPIC;

  return (
    <section
      aria-label="Meet Rowie — Service Guide and Smart Suggestions"
      className={`relative border-y border-white/[0.08] bg-[#070910]/90 ${className}`}
    >
      <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] px-4 sm:px-8 py-12 sm:py-16">
        <div className="rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#0B0F1A] via-[#080B13] to-[#0E1322] p-5 sm:p-8 shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
          {/* Header + Topic Tabs */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-white/[0.08]">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-mono uppercase tracking-[0.16em] text-amber-200">
                <Sparkles className="size-3 text-amber-300" aria-hidden="true" />
                <span>Meet Rowie · Official SparrowX Guide</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Not sure where to start? Let Rowie guide you.
              </h2>
            </div>

            <div className="flex flex-wrap gap-2" role="tablist" aria-label="SparrowX Services">
              {ROWIE_CONCIERGE_TOPICS.map((item) => {
                const selected = item.id === topic.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveId(item.id)}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                      selected
                        ? "bg-amber-400 text-[#06070A] font-semibold shadow-[0_0_20px_rgba(251,191,36,0.35)]"
                        : "border border-white/[0.12] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Rowie Mascot Action Pose + Service Talk + Suggestions */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center pt-6">
            <div className="lg:col-span-4 flex flex-col items-center justify-center text-center py-2">
              <RowieMascot3D pose={topic.pose} size="xl" priority />
              <span className="mt-2 text-[11px] font-mono uppercase tracking-[0.14em] text-amber-300/85">
                Rowie · {topic.label}
              </span>
            </div>

            <div className="lg:col-span-8 space-y-4">
              <div className="space-y-1.5">
                <h3 className="font-display text-xl sm:text-2xl font-bold text-white">
                  {topic.headline}
                </h3>
                <p className="text-sm text-zinc-300 leading-relaxed">
                  &ldquo;{topic.talk}&rdquo;
                </p>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#06080E]/85 p-4 space-y-2.5">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.14em] text-[#93B4FF]">
                  <Lightbulb className="size-3.5 text-amber-300" aria-hidden="true" />
                  <span>Rowie&apos;s Suggestions for You</span>
                </div>
                <ul className="space-y-2">
                  {topic.suggestions.map((tip) => (
                    <li key={tip} className="flex items-start gap-2.5 text-xs sm:text-[13px] text-zinc-200">
                      <CheckCircle2
                        className="size-4 text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={topic.href}
                  className="inline-flex items-center gap-2 rounded-xl bg-white hover:bg-amber-100 text-[#06070A] px-4 py-2.5 text-xs sm:text-sm font-bold transition-colors"
                >
                  <span>{topic.ctaLabel}</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => openRowieSupportAssistant(topic.askPrompt)}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-400/12 hover:bg-amber-400/22 px-4 py-2.5 text-xs sm:text-sm font-semibold text-amber-200 hover:text-white transition-colors cursor-pointer"
                >
                  <MessageSquare className="size-4" aria-hidden="true" />
                  <span>Ask Rowie Directly</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
