import React, { useEffect } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  Play,
  Sparkles,
  X,
} from "lucide-react";

export type CockpitTourSectionId =
  | "soc-overview"
  | "shield-soc-workbench"
  | "shield-threat-map"
  | "shield-ai-firewall"
  | "shield-defense-tools";

export type CockpitTourAction = "drill" | "audit" | "prompt" | "command";

export interface CockpitTourStep {
  id: string;
  code: string;
  sectionId: CockpitTourSectionId;
  title: string;
  subtitle: string;
  description: string;
  tip: string;
  action?: CockpitTourAction;
  actionLabel?: string;
}

export const COCKPIT_TOUR_STEPS: readonly CockpitTourStep[] = [
  {
    id: "security-posture",
    code: "01",
    sectionId: "soc-overview",
    title: "Security Posture Overview",
    subtitle: "Your website protection score at a glance",
    description:
      "Track your live Security Score (0–100%) and four core protection pillars—Edge WAF, DNS & SSL, AI & API Shield, and Proxy & Alerts—so you immediately know what is armed and what still needs setup.",
    tip: "Click any of the four pillar cards to jump straight to that setting.",
  },
  {
    id: "waf-radar",
    code: "02",
    sectionId: "shield-soc-workbench",
    title: "Live WAF Radar & Attack Triage",
    subtitle: "Inspect edge PoPs & practice incident containment",
    description:
      "Monitor live traffic latency across edge nodes (BOM-EDGE, MAA-POP, SIN-EDGE, and your origin), inspect real alerts in the Queue, and safely test automated blocking without touching production data.",
    tip: "Click any edge node on the radar to inspect its latency, TLS version, and armed WAF rules.",
    action: "drill",
    actionLabel: "Simulate Live Attack",
  },
  {
    id: "dns-origin",
    code: "03",
    sectionId: "shield-threat-map",
    title: "DNS Routing & Origin Audit",
    subtitle: "Proxy traffic through Edge WAF & check headers",
    description:
      "Verify your CNAME and TXT records so visitor traffic flows safely through SparrowX Edge WAF before reaching your origin server, safeguard your WAF sensor key, and scan live TLS/HSTS/CSP headers.",
    tip: "Run an Origin Audit after deploying any site update to catch missing security headers fast.",
    action: "audit",
    actionLabel: "Focus Origin Audit",
  },
  {
    id: "ai-hardening",
    code: "04",
    sectionId: "shield-ai-firewall",
    title: "AI Firewall & Server Hardening",
    subtitle: "Block prompt attacks & export VPS proxy configs",
    description:
      "Inspect prompts and API inputs for jailbreaks, tool abuse, or leaked secrets with automatic redaction—and directly below, export ready-to-paste Nginx, Caddy, Cloudflare Tunnel, or Express hardening configs.",
    tip: "Click any preset chip and copy the generated WAF rule directly into your edge firewall.",
    action: "prompt",
    actionLabel: "Test Prompt Injection",
  },
  {
    id: "blocklist-stream",
    code: "05",
    sectionId: "shield-defense-tools",
    title: "IP Blocklist, Alerts & Live Stream",
    subtitle: "Ban bad actors, route alerts & review logs",
    description:
      "Turn malicious IPv4/CIDR addresses or domains into instant firewall drop rules, connect Discord/Slack/PagerDuty alert webhooks, and filter every event inside the Live Edge Telemetry Stream below.",
    tip: "Press Ctrl+K / ⌘K anywhere in the dashboard for fast keyboard navigation and actions.",
    action: "command",
    actionLabel: "Open ⌘K Palette",
  },
] as const;

export interface ShieldCockpitTourProps {
  open: boolean;
  stepIndex: number;
  onStepChange: (nextIndex: number) => void;
  onClose: () => void;
  onRunAction?: (action: CockpitTourAction) => void;
}

export function ShieldCockpitTour({
  open,
  stepIndex,
  onStepChange,
  onClose,
  onRunAction,
}: ShieldCockpitTourProps) {
  const safeIndex = Math.max(0, Math.min(COCKPIT_TOUR_STEPS.length - 1, stepIndex));
  const step = COCKPIT_TOUR_STEPS[safeIndex]!;
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === COCKPIT_TOUR_STEPS.length - 1;

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const el = document.getElementById(step.sectionId);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [open, step.sectionId]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (inEditable) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (isLast) onClose();
        else onStepChange(safeIndex + 1);
      } else if (e.key === "ArrowLeft" && !isFirst) {
        e.preventDefault();
        onStepChange(safeIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, safeIndex, isFirst, isLast, onStepChange, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="spx-cockpit-tour-title"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[min(94vw,560px)] rounded-2xl border border-[#38BDF8]/40 bg-[#070B13]/95 backdrop-blur-2xl shadow-[0_24px_80px_-16px_rgba(0,0,0,0.92),0_0_36px_-12px_rgba(56,189,248,0.28)] spx-cockpit-frame overflow-clip"
    >
      {/* Top 5-Step Progress Rail */}
      <div className="flex items-center gap-1.5 px-4 pt-3 pb-2 border-b border-white/[0.08] bg-[#0B111E]/90">
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#7DD3FC] mr-1.5 shrink-0">
          <Compass className="size-3.5" aria-hidden="true" />
          <span>Quick Tour</span>
        </span>
        <div className="flex flex-1 items-center gap-1" role="group" aria-label="Tour steps">
          {COCKPIT_TOUR_STEPS.map((s, idx) => {
            const active = idx === safeIndex;
            const done = idx < safeIndex;
            return (
              <button
                key={s.id}
                type="button"
                aria-label={`Go to step ${idx + 1}: ${s.title}`}
                aria-current={active ? "step" : undefined}
                onClick={() => onStepChange(idx)}
                className={`h-1.5 flex-1 rounded-full transition-colors cursor-pointer ${
                  active
                    ? "bg-[#38BDF8]"
                    : done
                      ? "bg-[#10B981]/75 hover:bg-[#10B981]"
                      : "bg-white/[0.14] hover:bg-white/[0.28]"
                }`}
              />
            );
          })}
        </div>
        <span className="font-mono text-[10px] text-[#9AA5B8] tabular-nums ml-1.5 shrink-0">
          Step {safeIndex + 1} of {COCKPIT_TOUR_STEPS.length}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Quick Tour"
          className="ml-1 inline-flex size-6 items-center justify-center rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.12] text-[#9AA5B8] hover:text-white cursor-pointer shrink-0"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Body */}
      <div className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <span className="font-mono text-[10px] text-[#7DD3FC] block">
              {step.code} · {step.subtitle}
            </span>
            <h3
              id="spx-cockpit-tour-title"
              className="text-base font-semibold tracking-tight text-[#F3F6FB]"
            >
              {step.title}
            </h3>
          </div>

          {step.action && step.actionLabel && onRunAction ? (
            <button
              type="button"
              onClick={() => onRunAction(step.action!)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 px-3 text-xs font-semibold text-[#BAE6FD] transition-colors cursor-pointer"
            >
              {step.action === "prompt" ? (
                <Sparkles className="size-3.5" aria-hidden="true" />
              ) : (
                <Play className="size-3" aria-hidden="true" />
              )}
              <span>{step.actionLabel}</span>
            </button>
          ) : null}
        </div>

        <p className="text-xs leading-relaxed text-[#E6EDF7]">{step.description}</p>

        <div className="rounded-lg border border-white/[0.08] bg-[#0B101B] px-3 py-2 text-[11px] text-[#CBD5E1]">
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#6EE7B7] mr-2">
            Tip
          </span>
          <span>{step.tip}</span>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.07]">
          <span className="hidden sm:inline font-mono text-[10px] text-[#6E7B91]">
            ← / → to step · Esc to close
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={isFirst}
              onClick={() => onStepChange(safeIndex - 1)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/[0.12] bg-[#0B101B] hover:bg-white/[0.08] disabled:opacity-40 px-3 text-xs font-medium text-[#E6EDF7] cursor-pointer"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              onClick={() => (isLast ? onClose() : onStepChange(safeIndex + 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-gradient-to-b from-[#F3F6FB] to-[#D4DCE8] hover:from-white hover:to-[#E6EDF7] px-3.5 text-xs font-semibold text-[#04060A] cursor-pointer"
            >
              <span>{isLast ? "Finish Tour" : "Next"}</span>
              {!isLast ? <ArrowRight className="size-3.5" aria-hidden="true" /> : null}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
