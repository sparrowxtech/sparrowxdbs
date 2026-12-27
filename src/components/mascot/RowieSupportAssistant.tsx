import React, { useEffect, useId, useRef, useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Headphones,
  Loader2,
  MessageSquare,
  Phone,
  Send,
  Ticket,
  X,
} from "lucide-react";
import { RowieMascot3D, type RowiePose } from "@/components/mascot/RowieMascot3D";
import {
  detectRowieServiceContext,
  getRowieQuickPrompts,
  resolveRowieInstantReply,
  type RowieReplyAction,
  type RowieServiceId,
} from "@/lib/rowie-knowledge";
import { HUMAN_SUPPORT_COMMON_ISSUES } from "@/lib/human-support-issues";
import { CONTACT_TOPICS } from "@/lib/contact-inquiry";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/lib/whatsapp-support";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
import { IAAS_ONLY_REVIEW_MODE } from "@/lib/compliance-mode";
import { WhatsAppLogo } from "@/components/WhatsAppPlansToaster";

interface ChatTurn {
  id: string;
  role: "rowie" | "user";
  text: string;
  pose?: RowiePose;
  actions?: RowieReplyAction[] | undefined;
}

interface HumanChatTurn {
  id: string;
  role: "user" | "system";
  text: string;
}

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
  const [tab, setTab] = useState<"chat" | "human" | "ticket">("chat");
  const [serviceCtx, setServiceCtx] = useState<{ id: RowieServiceId; label: string }>({
    id: "master",
    label: "SparrowX Cloud",
  });
  const [activePose, setActivePose] = useState<RowiePose>("greeting");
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

  // Web-only Human Support Live Chat state
  const [humanIssue, setHumanIssue] = useState<string>(HUMAN_SUPPORT_COMMON_ISSUES[0]);
  const [humanName, setHumanName] = useState("");
  const [humanMobile, setHumanMobile] = useState("");
  const [humanContact, setHumanContact] = useState("");
  const [humanInitialMessage, setHumanInitialMessage] = useState("");
  const [humanFollowup, setHumanFollowup] = useState("");
  const [humanSessionId, setHumanSessionId] = useState("");
  const [humanMessages, setHumanMessages] = useState<HumanChatTurn[]>([]);
  const [humanBusy, setHumanBusy] = useState(false);
  const [humanError, setHumanError] = useState("");
  const [humanOtp, setHumanOtp] = useState("");
  const [humanChallengeToken, setHumanChallengeToken] = useState("");
  const [humanOtpSentTo, setHumanOtpSentTo] = useState("");
  const [humanOtpSending, setHumanOtpSending] = useState(false);

  // Direct ticket state
  const [ticketName, setTicketName] = useState("");
  const [ticketEmail, setTicketEmail] = useState("");
  const [ticketTopic, setTicketTopic] = useState<string>(CONTACT_TOPICS[0] as string);
  const [ticketMessage, setTicketMessage] = useState("");
  const [ticketBusy, setTicketBusy] = useState(false);
  const [ticketError, setTicketError] = useState("");
  const [createdTicketId, setCreatedTicketId] = useState("");

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const humanEndRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (open && tab === "chat") {
      threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    } else if (open && tab === "human") {
      humanEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, humanMessages, open, tab]);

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

  const handleSendHumanOtp = async () => {
    if (humanOtpSending) return;
    setHumanError("");
    const name = humanName.trim();
    const mobile = humanMobile.trim();
    const contact = humanContact.trim();
    if (!name || !mobile || !contact) {
      setHumanError("Enter your name, mobile number, and email address first.");
      setActivePose("error");
      return;
    }

    setHumanOtpSending(true);
    setActivePose("coding");
    try {
      const res = await fetch("/api/support/live-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "send-otp",
          name,
          mobile,
          contact,
          website: "",
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        challengeToken?: string;
        maskedEmail?: string;
        error?: string;
      } | null;

      if (res.ok && data?.ok && data.challengeToken) {
        setHumanChallengeToken(data.challengeToken);
        setHumanOtpSentTo(data.maskedEmail || contact);
        setHumanOtp("");
        setActivePose("greeting");
        return;
      }
      setHumanError(data?.error || "Unable to send verification code right now.");
      setActivePose("error");
    } catch {
      setHumanError("Network error sending verification code. Please try again.");
      setActivePose("error");
    } finally {
      setHumanOtpSending(false);
    }
  };

  const handleStartHumanChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (humanBusy) return;
    setHumanError("");
    const name = humanName.trim();
    const mobile = humanMobile.trim();
    const contact = humanContact.trim();
    const msg = humanInitialMessage.trim();
    if (!name || !mobile || !contact || !msg) {
      setHumanError("Please enter your name, mobile number, email address, and issue details.");
      setActivePose("error");
      return;
    }
    if (!humanChallengeToken) {
      await handleSendHumanOtp();
      return;
    }
    if (!/^\d{6}$/.test(humanOtp.trim())) {
      setHumanError("Enter the 6-digit verification code sent to your email.");
      setActivePose("error");
      return;
    }

    setHumanBusy(true);
    setActivePose("coding");
    try {
      const pagePath = typeof window !== "undefined" ? window.location.pathname : "/";
      const res = await fetch("/api/support/live-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "start",
          name,
          mobile,
          contact,
          issue: humanIssue,
          message: msg,
          otp: humanOtp.trim(),
          challengeToken: humanChallengeToken,
          service: serviceCtx.label,
          pagePath,
          website: "",
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        sessionId?: string;
        error?: string;
      } | null;

      if (res.ok && data?.ok && data.sessionId) {
        setHumanSessionId(data.sessionId);
        setHumanMessages([
          { id: `hu-${Date.now()}`, role: "user", text: msg },
          {
            id: `hs-${Date.now()}`,
            role: "system",
            text: `Live session ${data.sessionId} started! Your verified email (${contact}), mobile (${mobile}), and issue "${humanIssue}" have been sent to our human support team. You can send follow-up messages right here.`,
          },
        ]);
        setHumanInitialMessage("");
        setActivePose("victory");
        return;
      }
      setHumanError(data?.error || "Unable to start live human support chat right now.");
      setActivePose("error");
    } catch {
      setHumanError("Network error connecting to human support. Please try again.");
      setActivePose("error");
    } finally {
      setHumanBusy(false);
    }
  };

  const handleSendHumanFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    const msg = humanFollowup.trim();
    if (!msg || humanBusy || !humanSessionId) return;
    setHumanError("");
    setHumanBusy(true);
    try {
      const pagePath = typeof window !== "undefined" ? window.location.pathname : "/";
      const res = await fetch("/api/support/live-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "followup",
          sessionId: humanSessionId,
          name: humanName.trim(),
          mobile: humanMobile.trim(),
          contact: humanContact.trim(),
          issue: humanIssue,
          message: msg,
          service: serviceCtx.label,
          pagePath,
          website: "",
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (res.ok && data?.ok) {
        setHumanMessages((prev) => [
          ...prev,
          { id: `hu-${Date.now()}`, role: "user", text: msg },
        ]);
        setHumanFollowup("");
        return;
      }
      setHumanError(data?.error || "Unable to send follow-up message.");
    } catch {
      setHumanError("Network error sending message. Please try again.");
    } finally {
      setHumanBusy(false);
    }
  };

  const handleResetHumanChat = () => {
    setHumanSessionId("");
    setHumanMessages([]);
    setHumanFollowup("");
    setHumanOtp("");
    setHumanChallengeToken("");
    setHumanOtpSentTo("");
    setHumanError("");
    setActivePose("greeting");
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
      setTicketError(
        data.error ||
          (IAAS_ONLY_REVIEW_MODE
            ? "Unable to create ticket right now. Try WhatsApp below."
            : "Unable to create ticket right now. Try WhatsApp or Discord below."),
      );
      setActivePose("error");
    } catch {
      setTicketError(
        IAAS_ONLY_REVIEW_MODE
          ? "Network error submitting ticket. Use WhatsApp below for instant help."
          : "Network error submitting ticket. Use WhatsApp or Discord below for instant help.",
      );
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
      {/* CLOSED STATE: Pure Zero-Box Floating 3D Rowie Sticker Launcher */}
      {!open && (
        <div
          data-rowie-assistant="launcher"
          className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-40 flex items-center pointer-events-none"
        >
          <button
            type="button"
            onClick={() => {
              setActivePose("greeting");
              setOpen(true);
            }}
            aria-label="Open Rowie Support Assistant"
            title="Click to ask Rowie (24/7 Support)"
            className="pointer-events-auto group relative bg-transparent border-0 p-0 transition-transform duration-200 hover:scale-110 hover:-rotate-3 cursor-pointer focus:outline-none"
          >
            <RowieMascot3D pose="hero" size="sm" floating interactive={false} />
          </button>
        </div>
      )}

      {/* OPEN STATE: Interactive Rowie Support & Engineering Assistant Drawer */}
      {open && (
        <aside
          data-rowie-assistant="open"
          aria-label="Rowie Support Assistant"
          className="fixed inset-x-3 sm:inset-x-auto sm:right-4 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto sm:mx-0 w-auto sm:w-[392px] max-w-[392px] max-h-[min(640px,calc(90dvh-env(safe-area-inset-bottom,0px)))] flex flex-col rounded-2xl border border-white/[0.14] bg-[#080B12]/96 text-[#F4F6FA] shadow-[0_28px_90px_rgba(0,0,0,0.88)] backdrop-blur-2xl overflow-hidden"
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
              className="size-10 sm:size-8 grid place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-400 hover:bg-white/10 hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* Mode Switcher: Ask Rowie vs Human Support vs Ticket */}
          <div className="px-4 pt-2.5 pb-2 border-b border-white/[0.06] grid grid-cols-3 gap-1.5 bg-[#06080E]/70">
            <button
              type="button"
              onClick={() => {
                setTab("chat");
                setActivePose("greeting");
              }}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                tab === "chat"
                  ? "bg-white/12 text-white border border-white/15"
                  : "text-zinc-400 hover:text-white border border-transparent"
              }`}
            >
              <MessageSquare className="size-3.5 text-amber-300 shrink-0" />
              <span className="truncate">Ask Rowie</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("human");
                setHumanError("");
                setActivePose(humanSessionId ? "victory" : "greeting");
              }}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                tab === "human"
                  ? "bg-white/12 text-white border border-white/15"
                  : "text-zinc-400 hover:text-white border border-transparent"
              }`}
            >
              <Headphones className="size-3.5 text-emerald-300 shrink-0" />
              <span className="truncate">Human Support</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("ticket");
                setCreatedTicketId("");
                setActivePose("hero");
              }}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                tab === "ticket"
                  ? "bg-white/12 text-white border border-white/15"
                  : "text-zinc-400 hover:text-white border border-transparent"
              }`}
            >
              <Ticket className="size-3.5 text-sky-300 shrink-0" />
              <span className="truncate">Ticket</span>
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
                  <button
                    type="button"
                    onClick={() => {
                      setTab("human");
                      setHumanError("");
                      setActivePose(humanSessionId ? "victory" : "greeting");
                    }}
                    className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-2 text-[11px] font-semibold text-emerald-200 transition-colors cursor-pointer"
                  >
                    <Headphones className="size-3.5 text-emerald-300" />
                    <span>Talk to Human Support (Live Web Chat)</span>
                  </button>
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
          ) : tab === "human" ? (
            /* Web-Only Live Human Support Chat Tab */
            humanSessionId ? (
              <>
                <div className="px-4 py-2 border-b border-white/[0.06] bg-emerald-500/[0.07] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-emerald-200 truncate">
                        Live Session: <span className="font-mono text-white">{humanSessionId}</span>
                      </p>
                      <p className="text-[10px] text-zinc-400 truncate inline-flex items-center gap-1">
                        <Phone className="size-2.5 text-emerald-400" />
                        <span>{humanMobile}</span>
                        <span>·</span>
                        <span>{humanIssue}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleResetHumanChat}
                      className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2 py-1 text-[10px] font-medium text-zinc-200 cursor-pointer shrink-0"
                    >
                      New Chat
                    </button>
                  </div>
                  <a
                    href={buildWhatsAppSupportUrl(
                      `Confirming my live support session ${humanSessionId} (Mobile: ${humanMobile})`,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[10px] font-medium text-emerald-300 hover:text-emerald-200 transition-colors"
                  >
                    <WhatsAppLogo className="size-3 text-[#25D366]" />
                    <span>Confirm Phone on WhatsApp (Optional · Free)</span>
                    <ArrowUpRight className="size-2.5" />
                  </a>
                </div>

                <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5 min-h-[210px]">
                  {humanMessages.map((turn) => (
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
                            : "border border-emerald-500/30 bg-emerald-500/10 text-emerald-100 rounded-bl-sm"
                        }`}
                      >
                        {turn.text}
                      </div>
                    </div>
                  ))}
                  {humanError && (
                    <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
                      {humanError}
                    </p>
                  )}
                  <div ref={humanEndRef} />
                </div>

                <form
                  onSubmit={(e) => void handleSendHumanFollowup(e)}
                  className="px-3.5 py-2.5 border-t border-white/[0.08] bg-[#06080D] flex items-center gap-2"
                >
                  <label htmlFor={`${uid}-human-followup`} className="sr-only">
                    Follow-up message to human support
                  </label>
                  <input
                    id={`${uid}-human-followup`}
                    type="text"
                    value={humanFollowup}
                    onChange={(e) => setHumanFollowup(e.target.value)}
                    placeholder="Send a follow-up to human support…"
                    className="flex-1 h-9 rounded-xl border border-white/12 bg-[#0B0F18] px-3 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400/60 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={humanBusy || !humanFollowup.trim()}
                    aria-label="Send message to human support"
                    className="size-9 rounded-xl bg-emerald-400 text-[#05080D] grid place-items-center disabled:opacity-45 cursor-pointer shrink-0"
                  >
                    {humanBusy ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                  </button>
                </form>
              </>
            ) : (
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                    1. Choose Common Issue
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {HUMAN_SUPPORT_COMMON_ISSUES.map((issue) => (
                      <button
                        key={issue}
                        type="button"
                        onClick={() => setHumanIssue(issue)}
                        className={`rounded-lg border px-2 py-1 text-[10px] font-medium text-left transition-colors cursor-pointer ${
                          humanIssue === issue
                            ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
                            : "border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-white"
                        }`}
                      >
                        {issue}
                      </button>
                    ))}
                  </div>
                </div>

                <form onSubmit={(e) => void handleStartHumanChat(e)} className="space-y-2 text-xs">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 pt-1">
                    2. Enter Contact Details for Human Support
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor={`${uid}-hname`} className="text-[11px] text-zinc-300 block">
                        Full Name *
                      </label>
                      <input
                        id={`${uid}-hname`}
                        type="text"
                        required
                        value={humanName}
                        onChange={(e) => setHumanName(e.target.value)}
                        placeholder="Alex"
                        className="w-full h-10 sm:h-8.5 rounded-lg border border-white/12 bg-[#0B0F18] px-2.5 text-sm sm:text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`${uid}-hmobile`} className="text-[11px] text-zinc-300 block">
                        Mobile Number *
                      </label>
                      <input
                        id={`${uid}-hmobile`}
                        type="tel"
                        required
                        value={humanMobile}
                        onChange={(e) => {
                          setHumanMobile(e.target.value);
                          if (humanChallengeToken) {
                            setHumanChallengeToken("");
                            setHumanOtp("");
                            setHumanOtpSentTo("");
                          }
                        }}
                        placeholder="+91 98765 43210"
                        className="w-full h-10 sm:h-8.5 rounded-lg border border-white/12 bg-[#0B0F18] px-2.5 text-sm sm:text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor={`${uid}-hcontact`} className="text-[11px] text-zinc-300 block">
                      Email Address (for free verification code) *
                    </label>
                    <input
                      id={`${uid}-hcontact`}
                      type="email"
                      required
                      value={humanContact}
                      onChange={(e) => {
                        setHumanContact(e.target.value);
                        if (humanChallengeToken) {
                          setHumanChallengeToken("");
                          setHumanOtp("");
                          setHumanOtpSentTo("");
                        }
                      }}
                      placeholder="you@domain.com"
                      className="w-full h-8.5 rounded-lg border border-white/12 bg-[#0B0F18] px-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor={`${uid}-hmsg`} className="text-[11px] text-zinc-300 block">
                      Describe Your Issue *
                    </label>
                    <textarea
                      id={`${uid}-hmsg`}
                      rows={2}
                      required
                      value={humanInitialMessage}
                      onChange={(e) => setHumanInitialMessage(e.target.value)}
                      placeholder="Tell our human engineer what happened…"
                      className="w-full rounded-lg border border-white/12 bg-[#0B0F18] p-2 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none resize-none"
                    />
                  </div>

                  {humanChallengeToken && (
                    <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`${uid}-hotp`}
                          className="text-[10px] font-semibold text-emerald-200"
                        >
                          Code sent to {humanOtpSentTo}
                        </label>
                        <button
                          type="button"
                          disabled={humanOtpSending}
                          onClick={() => void handleSendHumanOtp()}
                          className="text-[10px] font-medium text-sky-300 hover:text-sky-200 cursor-pointer disabled:opacity-50"
                        >
                          Resend Code
                        </button>
                      </div>
                      <input
                        id={`${uid}-hotp`}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={humanOtp}
                        onChange={(e) => setHumanOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="Enter 6-digit code"
                        className="w-full h-8.5 rounded-lg border border-emerald-400/40 bg-[#070B12] px-2.5 font-mono text-sm tracking-[0.25em] text-center text-white placeholder:text-zinc-500 placeholder:tracking-normal placeholder:text-xs focus:border-emerald-300 focus:outline-none"
                      />
                    </div>
                  )}

                  {humanError && (
                    <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
                      {humanError}
                    </p>
                  )}

                  {!humanChallengeToken ? (
                    <button
                      type="button"
                      disabled={humanOtpSending}
                      onClick={() => void handleSendHumanOtp()}
                      className="w-full h-9 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#05080D] font-bold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {humanOtpSending ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Headphones className="size-3.5" />
                      )}
                      <span>
                        {humanOtpSending ? "Sending Verification Code…" : "Send Free Verification Code"}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={humanBusy}
                      className="w-full h-9 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#05080D] font-bold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {humanBusy ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="size-3.5" />
                      )}
                      <span>
                        {humanBusy ? "Verifying & Connecting…" : "Verify & Start Live Human Support"}
                      </span>
                    </button>
                  )}
                </form>
              </div>
            )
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
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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
                        className="w-full h-10 sm:h-8.5 rounded-lg border border-white/12 bg-[#0B0F18] px-2.5 text-sm sm:text-xs text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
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
                        className="w-full h-10 sm:h-8.5 rounded-lg border border-white/12 bg-[#0B0F18] px-2.5 text-sm sm:text-xs text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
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
              {!IAAS_ONLY_REVIEW_MODE && (
              <a
                href={DISCORD_SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#5865F2]/45 bg-[#5865F2]/15 hover:bg-[#5865F2]/28 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 transition-colors"
              >
                <DiscordLogo className="size-3.5 text-[#8B95FF]" />
                <span>Discord</span>
              </a>
              )}
            </div>
          </div>
        </aside>
      )}
    </>
  );
}
