import React, { useCallback, useEffect, useState } from "react";
import { ArrowRight, CalendarCheck, Loader2, Lock, LogIn, RefreshCw, Sparkles } from "lucide-react";
import { emitDiscordTelemetry } from "@/lib/discord-telemetry";
import { SupportChannelButtons } from "@/components/support/SupportChannelButtons";
import { SparrowxMascotAvatar } from "@/components/SparrowxMascot";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";

const LazyUpiAutoPayModal = React.lazy(() =>
  import("@/components/UpiAutoPayModal").then((m) => ({ default: m.UpiAutoPayModal })),
);

const DIRECT_SUBSCRIBE_PLANS: Partial<
  Record<
    EntitledServiceKey,
    {
      planId: string;
      planName: string;
      amountInr: number;
      payService: "shield" | "infra" | "gateway" | "db" | "deploy";
      href?: string;
    }
  >
> = {
  shield: { planId: "plan-developer-starter", planName: "SparrowX Edge Core", amountInr: 430, payService: "shield" },
  infra: { planId: "xeon-vps-1", planName: "Xeon Gold-1 VPS", amountInr: 420, payService: "infra", href: "/infra/configure" },
  db: { planId: "db-starter", planName: "Startup Postgres", amountInr: 399, payService: "db" },
  deploy: { planId: "deploy-pro", planName: "SparrowX Deploy PaaS — Pro", amountInr: 499, payService: "deploy" },
  gateway: { planId: "gateway-starter", planName: "SparrowX API Gateway — Starter", amountInr: 799, payService: "gateway" },
};

/** Paid SparrowX services that require an active subscription/entitlement. */
export type EntitledServiceKey =
  | "game"
  | "infra"
  | "db"
  | "shield"
  | "gateway"
  | "deploy"
  | "agents";

export interface ServiceEntitlementInfo {
  active: boolean;
  plan?: string | undefined;
  expiresAt?: string | undefined;
  source?: string | undefined;
}

/** Contract of GET /api/client/entitlements (server-verified, never trusts localStorage). */
export interface EntitlementsResponse {
  authenticated: boolean;
  isAdmin: boolean;
  email: string | null;
  services: Partial<Record<EntitledServiceKey, ServiceEntitlementInfo>>;
}

export type EntitlementStatus =
  | "loading"
  | "unauthenticated"
  | "entitled"
  | "admin"
  | "no-subscription"
  | "error";

let cachedEntitlements: { at: number; data: EntitlementsResponse } | null = null;
const CACHE_MS = 30_000;

export async function fetchEntitlements(force = false): Promise<EntitlementsResponse> {
  if (!force && cachedEntitlements && Date.now() - cachedEntitlements.at < CACHE_MS) {
    return cachedEntitlements.data;
  }
  const res = await fetch("/api/client/entitlements", {
    credentials: "include",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (res.status === 401) {
    const data: EntitlementsResponse = {
      authenticated: false,
      isAdmin: false,
      email: null,
      services: {},
    };
    cachedEntitlements = { at: Date.now(), data };
    return data;
  }
  if (!res.ok) throw new Error(`Entitlement check failed (${res.status})`);
  const data = (await res.json()) as EntitlementsResponse;
  cachedEntitlements = { at: Date.now(), data };
  return data;
}

export function invalidateEntitlementsCache() {
  cachedEntitlements = null;
}

/** Server-verified entitlement hook. Fails closed (never grants access on error). */
export function useServiceEntitlement(service: EntitledServiceKey) {
  const [status, setStatus] = useState<EntitlementStatus>("loading");
  const [data, setData] = useState<EntitlementsResponse | null>(null);

  const load = useCallback(
    async (force = false) => {
      setStatus("loading");
      try {
        const result = await fetchEntitlements(force);
        setData(result);
        if (!result.authenticated) setStatus("unauthenticated");
        else if (result.isAdmin) setStatus("admin");
        else if (result.services[service]?.active) setStatus("entitled");
        else setStatus("no-subscription");
      } catch {
        setStatus("error");
      }
    },
    [service],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return {
    status,
    data,
    allowed: status === "entitled" || status === "admin",
    reload: () => load(true),
  };
}

export interface ServiceDemoGateProps {
  service: EntitledServiceKey;
  serviceName: string;
  children: React.ReactNode;
  /** Optional custom sign-in action; defaults to /login?next=<current path>. */
  onSignIn?: (() => void) | undefined;
  /** Short description shown on the demo screen. */
  description?: string | undefined;
  /** Render without full-height wrapper (for embedding inside an existing shell). */
  embedded?: boolean | undefined;
}

function DemoRequestForm({ service, serviceName, email }: { service: string; serviceName: string; email: string | null }) {
  const [name, setName] = useState("");
  const [contactEmail, setContactEmail] = useState(email ?? "");
  const [company, setCompany] = useState("");
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (state === "sending") return;
    if (name.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contactEmail.trim())) {
      setState("error");
      return;
    }
    setState("sending");
    const result = await emitDiscordTelemetry({
      category: "form",
      severity: "info",
      service: serviceName,
      title: `Demo Request · ${serviceName}`,
      description: message.trim().slice(0, 700) || undefined,
      fields: {
        Name: name.trim().slice(0, 80),
        Email: contactEmail.trim().slice(0, 120),
        Company: company.trim().slice(0, 120) || undefined,
        "Service Key": service,
      },
    });
    setState(result.ok ? "sent" : "error");
  };

  if (state === "sent") {
    return (
      <div role="status" className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-sm text-emerald-100">
        Thanks! Our team received your {serviceName} demo request and will reach out shortly. For a faster reply, ping us on Discord or WhatsApp.
      </div>
    );
  }

  const inputCls =
    "w-full rounded-lg border border-white/12 bg-[#05070C] px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/60 focus:ring-2 focus:ring-amber-400/20";

  return (
    <form onSubmit={submit} className="space-y-2.5 text-left" noValidate>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-zinc-400">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" className={inputCls} placeholder="Your name" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-zinc-400">Work email</span>
          <input value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} required type="email" autoComplete="email" className={inputCls} placeholder="you@company.com" />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-[11px] font-medium text-zinc-400">Company (optional)</span>
        <input value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="organization" className={inputCls} placeholder="Company or project" />
      </label>
      <label className="block space-y-1">
        <span className="text-[11px] font-medium text-zinc-400">What would you like to see? (optional)</span>
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} maxLength={700} className={`${inputCls} resize-none`} placeholder="Workload, team size, timeline…" />
      </label>
      {state === "error" && (
        <p role="alert" className="text-xs text-rose-300">
          Please enter your name and a valid email — or reach us instantly on Discord / WhatsApp below.
        </p>
      )}
      <button
        type="submit"
        disabled={state === "sending"}
        className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-60 text-black font-semibold px-5 py-2.5 text-sm transition-colors cursor-pointer"
      >
        {state === "sending" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <CalendarCheck className="size-4" aria-hidden="true" />}
        <span>{state === "sending" ? "Sending…" : "Request a Live Demo"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </button>
    </form>
  );
}

export function ServiceDemoContactCard({
  service,
  serviceName,
  description,
  email,
  onSubscribed,
}: {
  service: EntitledServiceKey;
  serviceName: string;
  description?: string | undefined;
  email: string | null;
  onSubscribed?: (() => void) | undefined;
}) {
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const directPlan = DIRECT_SUBSCRIBE_PLANS[service];

  return (
    <div
      data-testid="service-demo-gate"
      role="region"
      aria-label={`${serviceName} — Contact us for a demo`}
      className="w-full max-w-xl mx-auto rounded-xl border border-white/15 bg-[#090C14]/95 p-6 sm:p-8 text-center space-y-5"
    >
      <div className="flex flex-col items-center gap-2">
        <SparrowxMascotAvatar size="lg" showOnlineDot />
        <div className="inline-flex items-center gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
          <Lock className="size-3.5" aria-hidden="true" />
          <span>No active {serviceName} subscription</span>
        </div>
      </div>
      <div className="space-y-2">
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
          Contact us for a {serviceName} demo
        </h2>
        <p className="text-sm text-zinc-400 leading-relaxed max-w-md mx-auto">
          {description ??
            `Your account doesn't have an active ${serviceName} plan yet. Our engineers will walk you through a live demo, size the right plan, and activate your dashboard.`}
        </p>
        {directPlan ? (
          <div className="pt-2">
            {directPlan.href ? (
              <a
                href={directPlan.href}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-white hover:bg-zinc-200 text-black font-semibold px-5 py-2.5 text-sm transition-colors cursor-pointer"
              >
                <SparrowxCoinIcon className="size-4" size={16} lowPriority />
                <span>
                  Configure &amp; Deploy (from ₹{directPlan.amountInr.toLocaleString("en-IN")}/mo)
                </span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
            ) : (
              <button
                type="button"
                onClick={() => setSubscribeOpen(true)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-white hover:bg-zinc-200 text-black font-semibold px-5 py-2.5 text-sm transition-colors cursor-pointer"
              >
                <SparrowxCoinIcon className="size-4" size={16} lowPriority />
                <span>
                  Subscribe &amp; Unlock Dashboard (₹{directPlan.amountInr.toLocaleString("en-IN")}/mo)
                </span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <p className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#C7D2FE]">
            <SparrowxCoinIcon className="size-3.5" size={14} lowPriority />
            <span>Or activate immediately using SparrowX Coins (1 Coin = ₹1 INR)</span>
          </p>
        )}
      </div>
      <SupportChannelButtons
        whatsappMessage={`Hi SparrowX, I'd like a demo of ${serviceName}${email ? ` (account: ${email})` : ""}.`}
        discordLabel="Book Demo on Discord"
        whatsappLabel="Demo on WhatsApp"
        compact
      />
      <div className="relative py-1">
        <div className="absolute inset-0 flex items-center" aria-hidden="true">
          <div className="w-full border-t border-white/10" />
        </div>
        <span className="relative bg-[#090C14] px-3 text-[11px] uppercase tracking-wider text-zinc-500">
          or send a demo request
        </span>
      </div>
      <DemoRequestForm service={service} serviceName={serviceName} email={email} />
      {directPlan && subscribeOpen ? (
        <React.Suspense fallback={null}>
          <LazyUpiAutoPayModal
            open={subscribeOpen}
            onClose={() => setSubscribeOpen(false)}
            service={directPlan.payService}
            planId={directPlan.planId}
            planName={directPlan.planName}
            amountInr={directPlan.amountInr}
            customerEmail={email ?? ""}
            onPaymentConfirmed={() => {
              setSubscribeOpen(false);
              invalidateEntitlementsCache();
              onSubscribed?.();
            }}
          />
        </React.Suspense>
      ) : null}
    </div>
  );
}

/**
 * Wraps a paid service dashboard. Shows:
 *  - sign-in prompt when logged out
 *  - "Contact us for a demo" (Discord + WhatsApp + demo form) when no active subscription
 *  - the dashboard for entitled users and admins
 * Fails closed: network/server errors never unlock the dashboard.
 */
export function ServiceDemoGate({
  service,
  serviceName,
  children,
  onSignIn,
  description,
  embedded = false,
}: ServiceDemoGateProps) {
  const { status, data, reload } = useServiceEntitlement(service);

  if (status === "entitled" || status === "admin") return <>{children}</>;

  const wrap = (node: React.ReactNode) => (
    <div className={embedded ? "py-8 px-4" : "min-h-[70vh] flex items-center justify-center px-4 py-12 bg-[#05070B]"}>
      {node}
    </div>
  );

  if (status === "loading") {
    return wrap(
      <div role="status" className="inline-flex items-center gap-2 text-sm text-zinc-400">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        <span>Verifying your {serviceName} subscription…</span>
      </div>,
    );
  }

  if (status === "unauthenticated") {
    const handleSignIn = () => {
      if (onSignIn) return onSignIn();
      if (typeof window === "undefined") return;
      const next = `${window.location.pathname}${window.location.search}`;
      window.location.assign(`/login?next=${encodeURIComponent(next)}`);
    };
    return wrap(
      <div data-testid="service-signin-gate" className="w-full max-w-md mx-auto rounded-2xl border border-white/15 bg-[#090C14]/95 p-7 text-center space-y-5">
        <div className="mx-auto inline-flex">
          <SparrowxMascotAvatar size="lg" showOnlineDot />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-xl font-bold text-white inline-flex items-center justify-center gap-2">
            <LogIn className="size-5 text-sky-300" aria-hidden="true" />
            <span>Sign in to open {serviceName}</span>
          </h2>
          <p className="text-sm text-zinc-400">
            Use your SparrowX account &amp; unified SparrowX Coins wallet across all 12 platforms.
          </p>
        </div>
        <button
          type="button"
          onClick={handleSignIn}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 text-black font-semibold px-5 py-2.5 text-sm cursor-pointer"
        >
          <span>Sign in</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
        <div className="pt-3 border-t border-white/10 space-y-2">
          <p className="text-xs text-zinc-500 inline-flex items-center gap-1.5">
            <Sparkles className="size-3.5 text-amber-300" aria-hidden="true" />
            New to SparrowX? Ask for a demo.
          </p>
          <SupportChannelButtons size="sm" compact whatsappMessage={`Hi SparrowX, I'd like a demo of ${serviceName}.`} />
        </div>
      </div>,
    );
  }

  if (status === "error") {
    return wrap(
      <div className="w-full max-w-md mx-auto rounded-2xl border border-rose-500/30 bg-[#0D0A0E] p-7 text-center space-y-4">
        <h2 className="text-lg font-bold text-white">We couldn't verify your {serviceName} subscription</h2>
        <p className="text-sm text-zinc-400">Please retry. If this keeps happening, contact our support desk.</p>
        <button
          type="button"
          onClick={() => void reload()}
          className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] px-4 py-2 text-sm text-white cursor-pointer"
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          <span>Retry</span>
        </button>
        <SupportChannelButtons size="sm" compact />
      </div>,
    );
  }

  return wrap(
    <ServiceDemoContactCard
      service={service}
      serviceName={serviceName}
      description={description}
      email={data?.email ?? null}
      onSubscribed={() => void reload()}
    />,
  );
}
