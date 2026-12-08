import React, { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, CheckCircle2, Loader2, MessageSquare, Send, Ticket, X } from "lucide-react";
import { RowieMascot3D, type RowiePose } from "@/components/mascot/RowieMascot3D";
import {
  detectRowieServiceContext,
  getRowieQuickPrompts,
  resolveRowieInstantReply,
  type RowieReplyAction,
  type RowieServiceId,
} from "@/lib/rowie-knowledge";
import { CONTACT_TOPICS } from "@/lib/contact-inquiry";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/lib/whatsapp-support";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
import { WhatsAppLogo } from "@/components/WhatsAppPlansToaster";

interface ChatTurn {
  id: string;
  role: "rowie" | "user";
  text: string;
  pose?: RowiePose;
  actions?: RowieReplyAction[] | undefined;
}

const NUDGE_DISMISSED_KEY = "spx_rowie_plan_nudge_dismissed";
const PLAN_SELECTOR = '#plans, #pricing, [id*="plan"], [id*="pricing"], [data-plans-section]';

export const OPEN_ROWIE_ASSISTANT_EVENT = "spx:open-rowie-assistant";

export function openRowieSupportAssistant(initialPrompt?: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(OPEN_ROWIE_ASSISTANT_EVENT, {
      detail: { prompt: initialPrompt },
    }),
  );
}

export function RowieSupportAssistant() {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"chat" | "ticket">("chat");
  const [serviceCtx, setServiceCtx] = useState<{ id: RowieServiceId; label: string }>({
    id: "master",
    label: "SparrowX Cloud",
  });
  const [activePose, setActivePose] = useState<RowiePose>("greeting");
  const [planNudgeOpen, setPlanNudgeOpen] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatTurn[]>([
    {
      id: "welcome",
      role: "rowie",
      pose: "greeting",
      text: "Chirp! I'm Rowie, your SparrowX Support Engineer. Ask me about server diagnostics, auto-fix, plans, or billing—or open a direct ticket!",
    },
  ]);

  // Direct ticket state
  const [ticketName, setTicketName] = useState("");
  const [ticketEmail, setTicketEmail] = useState("");
  const [ticketTopic, setTicketTopic] = useState<string>(CONTACT_TOPICS[0] as string);
  const [ticketMessage, setTicketMessage] = useState("");
  const [ticketBusy, setTicketBusy] = useState(false);
  const [ticketError, setTicketError] = useState("");
  const [createdTicketId, setCreatedTicketId] = useState("");

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const nudgeTriggeredRef = useRef(false);

  // Detect current service route & listen for external open triggers
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncContext = () => {
      setServiceCtx(
        detectRowieServiceContext(window.location.pathname, window.location.hostname),
      );
    };
    syncContext();

    const onOpenEvent = (e: Event) => {
      syncContext();
      setPlanNudgeOpen(false);
      setOpen(true);
      const detail = (e as CustomEvent<{ prompt?: string }>).detail;
      if (detail?.prompt) {
        setTab("chat");
        void handleAskRowie(detail.prompt);
      }
    };

    window.addEventListener("popstate", syncContext);
    window.addEventListener(OPEN_ROWIE_ASSISTANT_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener("popstate", syncContext);
      window.removeEventListener(OPEN_ROWIE_ASSISTANT_EVENT, onOpenEvent);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gentle marketing plan-helper speech bubble when scrolling into #plans / #pricing
  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    try {
      if (window.sessionStorage.getItem(NUDGE_DISMISSED_KEY) === "1") return;
    } catch {
      // ignore storage errors
    }

    let revealTimer: number | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && !nudgeTriggeredRef.current) {
            nudgeTriggeredRef.current = true;
            revealTimer = window.setTimeout(() => {
              setServiceCtx(
                detectRowieServiceContext(window.location.pathname, window.location.hostname),
              );
              setPlanNudgeOpen(true);
            }, 500);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.18 },
    );

    document.querySelectorAll(PLAN_SELECTOR).forEach((el) => observer.observe(el));

    return () => {
      observer.disconnect();
      if (revealTimer !== null) window.clearTimeout(revealTimer);
    };
  }, []);

  useEffect(() => {
    if (open && tab === "chat") {
      threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, open, tab]);

  const dismissNudge = () => {
    setPlanNudgeOpen(false);
    try {
      window.sessionStorage.setItem(NUDGE_DISMISSED_KEY, "1");
    } catch {
      // ignore
    }
  };

  const handleAskRowie = async (questionText: string) => {
    const clean = questionText.trim();
    if (!clean || sending) return;
    const ctx =
      typeof window !== "undefined"
        ? detectRowieServiceContext(window.location.pathname, window.location.hostname)
        : serviceCtx;

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: "user",
      text: clean,
    };
    setMessages((prev) => [...prev, userTurn]);
    setInput("");
    setSending(true);
    setActivePose("coding");

    try {
      const res = await fetch("/api/support/rowie", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: clean, service: ctx.id }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        answer?: string;
        pose?: RowiePose;
        actions?: RowieReplyAction[];
      } | null;

      if (res.ok && json?.ok && json.answer) {
        const nextPose = json.pose || "greeting";
        setActivePose(nextPose);
        setMessages((prev) => [
          ...prev,
          {
            id: `r-${Date.now()}`,
            role: "rowie",
            text: json.answer!,
            pose: nextPose,
            actions: json.actions,
          },
        ]);
        return;
      }
    } catch {
      // Fall back to instant deterministic knowledge
    } finally {
      setSending(false);
    }

    const fallback = resolveRowieInstantReply(clean, ctx.id);
    setActivePose(fallback.pose);
    setMessages((prev) => [
      ...prev,
      {
        id: `r-${Date.now()}`,
        role: "rowie",
        text: fallback.answer,
        pose: fallback.pose,
        actions: fallback.actions,
      },
    ]);
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ticketBusy) return;
    setTicketError("");
    if (!ticketName.trim() || !ticketEmail.trim() || !ticketMessage.trim()) {
      setTicketError("Fill in your name, email, and issue details.");
      setActivePose("error");
      return;
    }

    setTicketBusy(true);
    setActivePose("coding");
    try {
      const res = await fetch("/api/v1/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: ticketName.trim(),
          email: ticketEmail.trim(),
          topic: ticketTopic,
          message: `[Via Rowie Support Assistant · ${serviceCtx.label}]\n${ticketMessage.trim()}`,
          website: "",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ticketId?: string;
        error?: string;
      };
      if (res.status === 201 && data.ticketId) {
        setCreatedTicketId(data.ticketId);
        setActivePose("victory");
        setTicketMessage("");
        return;
      }
      setTicketError(data.error || "Unable to create ticket right now. Try WhatsApp or Discord below.");
      setActivePose("error");
    } catch {
      setTicketError("Network error submitting ticket. Use WhatsApp or Discord below for instant help.");
      setActivePose("error");
    } finally {
      setTicketBusy(false);
    }
  };

  const quickPrompts = getRowieQuickPrompts(serviceCtx.id);
  const whatsappUrl = buildWhatsAppSupportUrl(
    `Hi SparrowX Support! Rowie referred me from ${serviceCtx.label} — I'd love quick assistance.`,
  );

  return (
    <>
      {/* CLOSED STATE: Floating 3D Transparent Rowie Launcher + Optional Plan Nudge */}
      {!open && (
        <div
          data-rowie-assistant="launcher"
          className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2.5 pointer-events-none"
        >
          {planNudgeOpen && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto relative max-w-[272px] rounded-2xl border border-amber-400/35 bg-[#090C14]/95 p-3.5 text-xs text-zinc-200 shadow-[0_18px_48px_rgba(0,0,0,0.78)] backdrop-blur-xl"
            >
              <button
                type="button"
                onClick={dismissNudge}
                aria-label="Dismiss Rowie plan helper"
                className="absolute top-2 right-2 rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-300 pr-5">
                Rowie · Plan Advisor
              </p>
              <p className="mt-1 leading-relaxed text-zinc-300">
                Comparing <strong className="text-white">{serviceCtx.label}</strong> plans? Ask me
                to size your workload or chat live on WhatsApp!
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    dismissNudge();
                    setOpen(true);
                    setTab("chat");
                  }}
                  className="flex-1 rounded-lg bg-gradient-to-r from-[#FFF7ED] via-white to-[#EFF6FF] px-2.5 py-1.5 text-[11px] font-bold text-[#06070A] hover:opacity-95 cursor-pointer"
                >
                  Ask Rowie
                </button>
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                >
                  <WhatsAppLogo className="size-3.5 text-[#25D366]" />
                  <span>WhatsApp</span>
                </a>
              </div>
            </div>
          )}

          <div className="pointer-events-auto flex items-center gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Chat on WhatsApp ${WHATSAPP_SUPPORT_DISPLAY}`}
              title={`WhatsApp Support · ${WHATSAPP_SUPPORT_DISPLAY}`}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-[#071510]/92 px-3 py-2 text-[11px] font-medium text-emerald-300 shadow-[0_8px_24px_rgba(0,0,0,0.55)] backdrop-blur-md hover:border-emerald-400 hover:bg-emerald-950 transition-colors"
            >
              <WhatsAppLogo className="size-3.5 text-[#25D366]" />
              <span>WhatsApp</span>
            </a>

            <button
              type="button"
              onClick={() => {
                setPlanNudgeOpen(false);
                setActivePose("greeting");
                setOpen(true);
              }}
              aria-label="Open Rowie Support Assistant"
              className="group relative flex items-center gap-2 rounded-full border border-white/15 bg-[#090C14]/92 pl-2 pr-4 py-1.5 text-left shadow-[0_14px_40px_rgba(0,0,0,0.75)] backdrop-blur-xl hover:border-amber-300/45 hover:bg-[#0D121E] transition-all cursor-pointer"
            >
              <div className="-my-3 -ml-1">
                <RowieMascot3D pose="hero" size="sm" floating interactive={false} />
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  <span className="text-xs font-bold text-white">Ask Rowie</span>
                </div>
                <span className="block text-[10px] font-mono text-zinc-400 group-hover:text-amber-200 transition-colors">
                  24/7 Support Engineer
                </span>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* OPEN STATE: Interactive Rowie Support & Engineering Assistant Drawer */}
      {open && (
        <aside
          data-rowie-assistant="open"
          aria-label="Rowie Support Assistant"
          className="fixed bottom-4 right-4 z-50 w-[calc(100vw-1.5rem)] max-w-[392px] max-h-[min(640px,calc(100dvh-2rem))] flex flex-col rounded-2xl border border-white/[0.14] bg-[#080B12]/96 text-[#F4F6FA] shadow-[0_28px_90px_rgba(0,0,0,0.88)] backdrop-blur-2xl overflow-hidden"
        >
          {/* Top Hairline */}
          <div
            aria-hidden="true"
            className="h-px w-full bg-gradient-to-r from-transparent via-amber-300/65 to-transparent"
          />

          {/* Header with Live 3D Transparent Rowie Stage */}
          <div className="relative px-4 pt-3.5 pb-3 border-b border-white/[0.08] bg-gradient-to-b from-white/[0.03] to-transparent flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="-my-2 shrink-0">
                <RowieMascot3D pose={activePose} size="sm" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-white tracking-tight">Rowie</h2>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-emerald-300">
                    <span className="size-1.5 rounded-full bg-emerald-400" />
                    Online
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 truncate">
                  {serviceCtx.label} · Support &amp; Auto-Fix Guide
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Rowie Support Assistant"
              className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* Mode Switcher: Ask Rowie vs Create Ticket */}
          <div className="px-4 pt-2.5 pb-2 border-b border-white/[0.06] grid grid-cols-2 gap-1.5 bg-[#06080E]/70">
            <button
              type="button"
              onClick={() => {
                setTab("chat");
                setActivePose("greeting");
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                tab === "chat"
                  ? "bg-white/12 text-white border border-white/15"
                  : "text-zinc-400 hover:text-white border border-transparent"
              }`}
            >
              <MessageSquare className="size-3.5 text-amber-300" />
              <span>Ask Rowie</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("ticket");
                setCreatedTicketId("");
                setActivePose("hero");
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                tab === "ticket"
                  ? "bg-white/12 text-white border border-white/15"
                  : "text-zinc-400 hover:text-white border border-transparent"
              }`}
            >
              <Ticket className="size-3.5 text-sky-300" />
              <span>Support Ticket</span>
            </button>
          </div>

          {tab === "chat" ? (
            <>
              {/* Conversation Thread */}
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-[230px]">
                {messages.map((turn) => (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${
                      turn.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        turn.role === "user"
                          ? "bg-[#5B87FF] text-white font-medium rounded-br-sm"
                          : "border border-white/[0.09] bg-[#0D111B] text-zinc-200 rounded-bl-sm"
                      }`}
                    >
                      {turn.text}
                    </div>

                    {turn.actions && turn.actions.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {turn.actions.map((act) => (
                          <a
                            key={act.label + act.href}
                            href={act.href}
                            target={act.external ? "_blank" : undefined}
                            rel={act.external ? "noopener noreferrer" : undefined}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-amber-400/10 hover:bg-amber-400/20 px-2.5 py-1 text-[11px] font-medium text-amber-200 transition-colors"
                          >
                            <span>{act.label}</span>
                            <ArrowUpRight className="size-3" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {sending && (
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="size-3.5 animate-spin text-sky-400" />
                    <span>Rowie is checking SparrowX systems…</span>
                  </div>
                )}

                {/* Quick Context Prompts */}
                <div className="pt-1 space-y-1.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                    Suggested for {serviceCtx.label}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {quickPrompts.map((qp) => (
                      <button
                        key={qp.id}
                        type="button"
                        disabled={sending}
                        onClick={() => void handleAskRowie(qp.question)}
                        onMouseEnter={() => setActivePose(qp.pose)}
                        className="rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] hover:border-white/20 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:text-white text-left transition-colors cursor-pointer"
                      >
                        {qp.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div ref={threadEndRef} />
              </div>

              {/* Input Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAskRowie(input);
                }}
                className="px-3.5 py-2.5 border-t border-white/[0.08] bg-[#06080D] flex items-center gap-2"
              >
                <label htmlFor={`${uid}-rowie-input`} className="sr-only">
                  Ask Rowie a question
                </label>
                <input
                  id={`${uid}-rowie-input`}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask Rowie about errors, servers, or plans…"
                  className="flex-1 h-9 rounded-xl border border-white/12 bg-[#0B0F18] px-3 text-xs text-white placeholder:text-zinc-500 focus:border-amber-300/50 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  aria-label="Send message to Rowie"
                  className="size-9 rounded-xl bg-gradient-to-r from-[#FFF7ED] via-white to-[#EFF6FF] text-[#06070A] grid place-items-center disabled:opacity-45 cursor-pointer shrink-0"
                >
                  <Send className="size-3.5" />
                </button>
              </form>
            </>
          ) : (
            /* Direct Engineering Ticket Tab */
            <div className="flex-1 overflow-y-auto px-4 py-3.5">
              {createdTicketId ? (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-center space-y-3">
                  <div className="mx-auto flex justify-center">
                    <RowieMascot3D pose="victory" size="md" />
                  </div>
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                      <CheckCircle2 className="size-4" />
                      <span>Ticket Dispatched to Engineering!</span>
                    </div>
                    <p className="font-mono text-xs text-white">
                      Ticket ID: <strong>{createdTicketId}</strong>
                    </p>
                    <p className="text-[11px] text-zinc-300 leading-relaxed">
                      Rowie routed your request straight to our on-call engineers. We&apos;ll reply
                      to <strong>{ticketEmail}</strong> shortly.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreatedTicketId("")}
                    className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs text-zinc-200 cursor-pointer"
                  >
                    Open Another Ticket
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmitTicket} className="space-y-2.5 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor={`${uid}-tname`} className="text-[11px] text-zinc-300 block">
                        Your Name
                      </label>
                      <input
                        id={`${uid}-tname`}
                        type="text"
                        required
                        value={ticketName}
                        onChange={(e) => setTicketName(e.target.value)}
                        placeholder="Alex"
                        className="w-full h-8.5 rounded-lg border border-white/12 bg-[#0B0F18] px-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`${uid}-temail`} className="text-[11px] text-zinc-300 block">
                        Email
                      </label>
                      <input
                        id={`${uid}-temail`}
                        type="email"
                        required
                        value={ticketEmail}
                        onChange={(e) => setTicketEmail(e.target.value)}
                        placeholder="you@domain.com"
                        className="w-full h-8.5 rounded-lg border border-white/12 bg-[#0B0F18] px-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor={`${uid}-ttopic`} className="text-[11px] text-zinc-300 block">
                      Service / Topic
                    </label>
                    <select
                      id={`${uid}-ttopic`}
                      value={ticketTopic}
                      onChange={(e) => setTicketTopic(e.target.value)}
                      className="w-full h-8.5 rounded-lg border border-white/12 bg-[#0B0F18] px-2.5 text-xs text-white focus:border-sky-400 focus:outline-none"
                    >
                      {CONTACT_TOPICS.map((t) => (
                        <option key={t} value={t} className="bg-[#080B12] text-white">
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor={`${uid}-tmsg`} className="text-[11px] text-zinc-300 block">
                      How can Rowie &amp; our engineers help?
                    </label>
                    <textarea
                      id={`${uid}-tmsg`}
                      rows={3}
                      required
                      value={ticketMessage}
                      onChange={(e) => setTicketMessage(e.target.value)}
                      placeholder="Include your server hostname, error message, or plan requirement…"
                      className="w-full rounded-lg border border-white/12 bg-[#0B0F18] p-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none resize-none"
                    />
                  </div>

                  {ticketError && (
                    <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
                      {ticketError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={ticketBusy}
                    className="w-full h-9 rounded-xl bg-gradient-to-r from-[#FFF7ED] via-white to-[#EFF6FF] text-[#06070A] font-bold text-xs inline-flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  >
                    {ticketBusy ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                    <span>{ticketBusy ? "Dispatching Ticket…" : "Dispatch Support Ticket"}</span>
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Persistent Live Human Engineer Escalation Bar */}
          <div className="px-3.5 py-2.5 border-t border-white/[0.08] bg-[#05070B] flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono text-zinc-400">Live Engineers:</span>
            <div className="flex items-center gap-1.5">
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/12 hover:bg-emerald-500/22 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 transition-colors"
              >
                <WhatsAppLogo className="size-3.5 text-[#25D366]" />
                <span>WhatsApp</span>
              </a>
              <a
                href={DISCORD_SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#5865F2]/45 bg-[#5865F2]/15 hover:bg-[#5865F2]/28 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 transition-colors"
              >
                <DiscordLogo className="size-3.5 text-[#8B95FF]" />
                <span>Discord</span>
              </a>
            </div>
          </div>
        </aside>
      )}
    </>
  );
}
