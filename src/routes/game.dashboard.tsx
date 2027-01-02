import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ExternalLink,
  FileText,
  Gift,
  LifeBuoy,
  Loader2,
  LogOut,
  Plus,
  ReceiptText,
  RefreshCw,
  Rocket,
  Server,
  ShieldCheck,
  Wrench,
  X,
} from "lucide-react";
import { ServiceBillingDrawer, type BillingDrawerMode } from "@/services/billing/components/ServiceBillingDrawer";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { ClientBillingHub, type ClientBillingTab } from "@/services/billing/components/ClientBillingHub";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DashboardShellSkeleton, Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { getSessionSummary, logout, redeemPromo } from "@/services/game/lib/portal.functions";
import { clearSessionToken, issueSignedSessionToken } from "@/services/platform/lib/advanced-features";
import { checkMasterSsoStatus, clearMasterSsoSession } from "@/services/gateway/lib/developer-connection";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";
import { PanelCredentials } from "@/services/game/components/PanelCredentials";
import { TopUpDialog } from "@/services/game/components/TopUpDialog";
import { DeployPlans } from "@/services/game/components/DeployPlans";
import { EggCatalogSection } from "@/services/game/components/EggCatalogSection";
import { AdminControlPanel } from "@/services/game/components/AdminControlPanel";
import { GameDiagnosticsPanel } from "@/services/game/components/GameDiagnosticsPanel";
import { ServerList } from "@/services/game/components/ServerList";
import { SubscriptionManager } from "@/services/game/components/SubscriptionManager";
import { Transactions } from "@/services/game/components/Transactions";
import { DashboardSubscriptionLock } from "@/services/billing/components/DashboardSubscriptionLock";
import { ServiceConfigGuard } from "@/components/ui/NotConfiguredNotice";
import { AdminQuickClientInspector } from "@/services/support/components/AdminQuickClientInspector";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";
import {
  errorText,
  isUnauthenticatedError,
  useDashboard,
  usePaymenterBilling,
  useRefreshAll,
  useServers,
} from "@/services/game/components/hooks";
import type { EggCatalogItem } from "@/routes/api/game/eggs-catalog";

type WorkspaceTab = "servers" | "deploy" | "billing" | "ledger";

export const Route = createFileRoute("/game/dashboard")({
  ssr: false,
  validateSearch: (
    s: Record<string, unknown>,
  ): {
    deploy?: string | undefined;
    egg?: string | undefined;
    section?: "games" | "applications" | "generic" | undefined;
    tab?: WorkspaceTab | undefined;
    auth_error?: string | undefined;
  } => ({
    deploy: typeof s.deploy === "string" && /^[a-z0-9-]{1,40}$/.test(s.deploy) ? s.deploy : undefined,
    egg: typeof s.egg === "string" && s.egg.trim().length > 0 ? s.egg.trim().slice(0, 80) : undefined,
    section:
      s.section === "games" || s.section === "applications" || s.section === "generic"
        ? s.section
        : undefined,
    tab:
      s.tab === "servers" || s.tab === "deploy" || s.tab === "billing" || s.tab === "ledger"
        ? s.tab
        : undefined,
    auth_error: typeof s.auth_error === "string" ? s.auth_error.slice(0, 200) : undefined,
  }),
  beforeLoad: async ({ search }) => {
    let me = await getSessionSummary().catch(() => null);
    if (!me) {
      const ssoStatus = await checkMasterSsoStatus();
      if (ssoStatus.status === "authenticated") {
        const sso = ssoStatus.user;
        issueSignedSessionToken({
          id: sso.id,
          email: sso.email,
          fullName: sso.fullName,
          role: sso.role,
          tenantId: sso.tenantId,
        });
        me = {
          id: sso.id,
          email: sso.email,
          username: sso.fullName || sso.email.split("@")[0] || "Player",
          avatarUrl: null,
        };
      } else if (ssoStatus.status === "unauthenticated") {
        clearSessionToken();
      }
    }
    if (!me) {
      clearSessionToken();
      const nextParams = new URLSearchParams();
      if (search.egg) nextParams.set("egg", search.egg);
      if (search.section) nextParams.set("section", search.section);
      if (search.deploy) nextParams.set("deploy", search.deploy);
      if (search.tab) nextParams.set("tab", search.tab);
      const nextTarget = `/game/dashboard${nextParams.toString() ? `?${nextParams.toString()}` : ""}`;
      throw redirect({
        href: `/login?next=${encodeURIComponent(nextTarget)}`,
      });
    }
  },
  head: () => ({
    meta: [
      { title: "Client Area — SparrowX Game Hosting" },
      {
        name: "description",
        content:
          "Manage your SparrowX game servers, Paymenter billing, invoices, support tickets, SparrowCoins wallet, and panel credentials.",
      },
      { name: "robots", content: "noindex, nofollow, noarchive" },
    ],
    links: [
      { rel: "icon", href: "/logos/sparrowx-main.png", type: "image/png" },
      { rel: "shortcut icon", href: "/logos/sparrowx-main.png" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Unbounded:wght@500;600;700;800&family=Manrope:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  pendingComponent: () => (
    <DashboardShellSkeleton
      kpiCount={3}
      label="Loading game dashboard…"
      className="theme-dashboard"
    />
  ),
  component: GameDashboard,
});

function formatDashboardAuthNotice(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("rate_limit") || lower.includes("rate limit") || lower.includes("too many")) {
    return "Too many authentication requests. Please wait a minute and try again.";
  }
  if (lower.includes("disposable") || lower.includes("temp")) {
    return "Disposable or temporary email addresses are not permitted.";
  }
  if (lower.includes("alt") || lower.includes("multi_account") || lower.includes("ip_limit")) {
    return "Anti-abuse protection blocked this request. Only 1 free server per person/network is allowed.";
  }
  if (lower.includes("banned") || lower.includes("suspended")) {
    return "Your account is currently restricted. Appeal on Discord if you need assistance.";
  }
  const clean = raw
    .replace(/^[A-Z0-9_]+:\s*/i, "")
    .replace(/https?:\/\/\S+/gi, "")
    .trim();
  return clean || "Authentication or verification failed. Please try again.";
}

function GameDashboard() {
  const {
    deploy,
    egg: initialEggQuery,
    section: initialSection,
    tab: initialTab,
    auth_error: initialAuthError,
  } = Route.useSearch();
  const [authBanner, setAuthBanner] = useState<string | null>(
    initialAuthError ? formatDashboardAuthNotice(initialAuthError) : null,
  );
  const { data, isLoading, isFetching: dashFetching, error } = useDashboard();
  const { data: servers, isFetching: serversFetching, error: serversError } = useServers();
  const { data: billing, isFetching: billingFetching } = usePaymenterBilling();
  const { data: banStatus } = useQuery<{
    ok?: boolean;
    discordInviteUrl?: string;
    user?: { email?: string; isBanned?: boolean; banReason?: string | null; bannedAt?: string | null } | null;
  }>({
    queryKey: ["free-hosting-ban-status"],
    queryFn: async () => {
      const res = await fetch("/api/free-hosting/status", { credentials: "include", cache: "no-store" });
      if (!res.ok) return { ok: false };
      return res.json();
    },
    staleTime: 30_000,
  });

  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>(
    initialTab ?? (deploy || initialEggQuery ? "deploy" : "servers"),
  );
  const [topUp, setTopUp] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [promoCode, setPromoCode] = useState("");
  const [selectedDeployEgg, setSelectedDeployEgg] = useState<EggCatalogItem | null>(null);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [billingDrawer, setBillingDrawer] = useState<BillingDrawerMode>({ open: false });
  const [billingTab, setBillingTab] = useState<ClientBillingTab>("services");
  const [serverSubTab, setServerSubTab] = useState<"servers" | "diagnostics">("servers");
  const [diagServerIdentifier, setDiagServerIdentifier] = useState<string | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const { resolvedTheme: dashTheme } = useDashboardTheme(true);
  const qc = useQueryClient();
  const refresh = useRefreshAll();
  const navigate = useNavigate();

  // Auto-select the egg passed from the /game landing page (?egg=...) and switch to Deploy tab
  useEffect(() => {
    if (!initialEggQuery || selectedDeployEgg) return;
    let cancelled = false;
    fetch("/api/game/eggs-catalog", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { eggs?: EggCatalogItem[] } | null) => {
        if (cancelled || !payload?.eggs?.length) return;
        const q = initialEggQuery.toLowerCase();
        const match =
          payload.eggs.find((e) => e.id.toLowerCase() === q) ??
          payload.eggs.find((e) => e.name.toLowerCase() === q) ??
          payload.eggs.find(
            (e) =>
              (!initialSection || e.section === initialSection) &&
              (e.name.toLowerCase().includes(q) ||
                e.repoPath.toLowerCase().includes(q) ||
                e.category.toLowerCase().includes(q)),
          ) ??
          payload.eggs.find(
            (e) =>
              e.name.toLowerCase().includes(q) ||
              e.repoPath.toLowerCase().includes(q) ||
              e.category.toLowerCase().includes(q),
          );
        if (match) {
          setSelectedDeployEgg(match);
          setWorkspaceTab("deploy");
          requestAnimationFrame(() => {
            document.getElementById("game-deploy-plans")?.scrollIntoView({ behavior: "smooth" });
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialEggQuery, initialSection, selectedDeployEgg]);

  const quickPromo = useMutation({
    mutationFn: () => redeemPromo({ data: { code: promoCode } }),
    onSuccess: async (res) => {
      await refresh();
      setPromoCode("");
      toast.success(`+${res.added} SparrowCoins credited`, {
        description: `New wallet balance: ${res.coins.toLocaleString("en-IN")} coins`,
      });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const signOut = async () => {
    setLeaving(true);
    await qc.cancelQueries();
    clearSessionToken();
    await clearMasterSsoSession();
    await logout().catch(() => {});
    qc.clear();
    navigate({ to: "/game", search: {}, replace: true });
  };

  const sessionExpired = Boolean(error && isUnauthenticatedError(error));

  useEffect(() => {
    if (sessionExpired) clearSessionToken();
  }, [sessionExpired]);

  useEffect(() => {
    if (initialAuthError) {
      setAuthBanner(formatDashboardAuthNotice(initialAuthError));
    }
  }, [initialAuthError]);

  const billingSummary = (
    data as
      | (typeof data & {
          billingSummary?: {
            activeServices: number;
            suspendedServices: number;
            unpaidInvoices: number;
            unpaidInvoicesTotalInr: number;
            openTickets: number;
            nextDueDate: string | null;
            dueSoonCount: number;
            degraded: boolean;
          };
        })
      | undefined
  )?.billingSummary;

  const onlineCount = servers?.filter((s) => s.status === "ONLINE").length ?? 0;
  const totalServers = servers?.length ?? 0;
  const activeServicesCount = billing?.kpis.activeServices ?? billingSummary?.activeServices ?? totalServers;
  const unpaidCount = billing?.kpis.unpaidInvoicesCount ?? billingSummary?.unpaidInvoices ?? 0;
  const unpaidTotalInr = billing?.kpis.unpaidInvoicesTotalInr ?? billingSummary?.unpaidInvoicesTotalInr ?? 0;
  const openTicketsCount = billing?.kpis.openTicketsCount ?? billingSummary?.openTickets ?? 0;
  const billingBadge = unpaidCount + openTicketsCount;

  const kpisExtra = billing?.kpis as
    | { nextDueDate?: string | null; nextRenewalAt?: string | null }
    | undefined;
  const nextDueIso = kpisExtra?.nextDueDate ?? kpisExtra?.nextRenewalAt ?? billingSummary?.nextDueDate ?? null;
  const nextDueLabel = (() => {
    if (!nextDueIso) return null;
    const d = new Date(nextDueIso);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
  })();

  const panelHealthMeta = (
    data as
      | (typeof data & {
          panelHealth?: {
            status: "connected" | "degraded" | "unlinked" | "unconfigured";
            configured?: boolean;
            linked?: boolean;
            ssoReady?: boolean;
            liveTelemetry?: boolean;
            lastSyncedAt?: string | null;
            message?: string | null;
          };
        })
      | undefined
  )?.panelHealth;

  const safePanelMessage = (raw?: string | null, fallback = "Service status syncing — please refresh shortly.") => {
    const text = (raw || "").trim();
    if (!text || /http\s*\d{3}|api temporarily|pterodactyl|unauthenticated|401|403|500|502|503|sudo\s+/i.test(text)) {
      return fallback;
    }
    return text;
  };

  const panelSyncState = (() => {
    if (panelHealthMeta) {
      if (panelHealthMeta.status === "unconfigured") {
        return {
          label: "Offline",
          detail: safePanelMessage(panelHealthMeta.message, "Service status syncing — please refresh shortly."),
          dotClass: "bg-rose-400",
          textClass: "text-rose-300",
        };
      }
      if (panelHealthMeta.status === "unlinked") {
        return {
          label: "Unlinked",
          detail: safePanelMessage(panelHealthMeta.message, "Reset password to link"),
          dotClass: "bg-amber-400",
          textClass: "text-amber-300",
        };
      }
      if (panelHealthMeta.status === "degraded" || serversError) {
        return {
          label: "Syncing",
          detail: safePanelMessage(panelHealthMeta.message, "Service status syncing — please refresh shortly."),
          dotClass: "bg-amber-400 animate-pulse",
          textClass: "text-amber-300",
        };
      }
      return {
        label: "Connected",
        detail: safePanelMessage(panelHealthMeta.message, "Live · 15s sync"),
        dotClass: "bg-emerald-400 animate-pulse",
        textClass: "text-emerald-300",
      };
    }
    if (serversError) {
      return {
        label: "Degraded",
        detail: "Telemetry retrying",
        dotClass: "bg-amber-400 animate-pulse",
        textClass: "text-amber-300",
      };
    }
    if (data && !data.integrations.pterodactyl) {
      return {
        label: "Offline",
        detail: "Panel not linked",
        dotClass: "bg-rose-400",
        textClass: "text-rose-300",
      };
    }
    return {
      label: "Connected",
      detail: "Live · 15s sync",
      dotClass: "bg-emerald-400 animate-pulse",
      textClass: "text-emerald-300",
    };
  })();

  const isAnySyncing = refreshingAll || dashFetching || serversFetching || billingFetching;
  const handleManualSync = async () => {
    setRefreshingAll(true);
    try {
      await refresh();
      toast.success("Client area & panel status refreshed");
    } finally {
      setRefreshingAll(false);
    }
  };

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: typeof Server;
    badge?: number | undefined;
    badgeTone?: "amber" | "neutral" | undefined;
  }> = [
    { id: "servers", label: "Servers", icon: Server, badge: totalServers || undefined, badgeTone: "neutral" },
    { id: "deploy", label: "Deploy Server", icon: Rocket },
    {
      id: "billing",
      label: "Billing & Tickets",
      icon: FileText,
      badge: billingBadge || undefined,
      badgeTone: unpaidCount > 0 ? "amber" : "neutral",
    },
    { id: "ledger", label: "Ledger", icon: ReceiptText },
  ];

  if (isServiceTemporarilyDisabled("game")) {
    return <ServiceDisabledNotice service="game" />;
  }

  return (
    <div
      className="theme-dashboard spx-dash-root min-h-screen overflow-x-clip bg-black text-[#F4F6FA]"
      data-dash-theme={dashTheme}
    >
      {/* Clean Jet-Black Sticky Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-black/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6 py-2.5 sm:py-3">
          <Link to="/game" search={{}} className="flex items-center gap-2 sm:gap-2.5 shrink-0 min-h-[44px] sm:min-h-0">
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX logo"
              width={32}
              height={32}
              className="size-8 object-contain shrink-0"
            />
            <span className="hidden font-display text-sm font-bold tracking-[0.16em] text-white sm:block">
              SPARROWX
            </span>
            <span className="hidden min-[400px]:inline-flex rounded-md border border-white/[0.08] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[10px] font-medium text-zinc-400">
              CLIENT AREA
            </span>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
            {data?.isAdmin && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className={`min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg px-2.5 sm:px-3 text-xs border ${
                  showAdminPanel
                    ? "border-white/30 bg-white text-black font-semibold hover:bg-zinc-200"
                    : "border-white/[0.08] bg-[#0A0A0A] text-emerald-300 hover:border-emerald-500/40"
                }`}
                onClick={() => setShowAdminPanel((v) => !v)}
                aria-label={showAdminPanel ? "Exit Admin Console" : "Open Admin Console"}
              >
                <ShieldCheck className="size-3.5" />
                <span className="hidden sm:inline">{showAdminPanel ? "Exit Admin" : "Admin Console"}</span>
              </Button>
            )}
            <Button
              asChild
              variant="secondary"
              size="sm"
              className="hidden h-9 rounded-lg px-3 text-xs border border-white/[0.08] bg-[#0A0A0A] text-zinc-300 hover:text-white hover:border-white/25 md:inline-flex"
            >
              <Link to="/free-hosting">
                <Gift className="size-3.5 text-zinc-400" /> Free Hosting
              </Link>
            </Button>
            <Button
              asChild
              variant="secondary"
              size="sm"
              className="hidden h-9 rounded-lg px-3 text-xs border border-white/[0.08] bg-[#0A0A0A] text-zinc-300 hover:text-white hover:border-white/25 sm:inline-flex"
            >
              <a href="/api/game/panel-sso?next=%2F" target="_blank" rel="noreferrer">
                <span>Panel SSO</span>
                <ExternalLink className="size-3" />
              </a>
            </Button>

            {/* Wallet Pill */}
            <div className="flex items-center gap-1 sm:gap-1.5 rounded-lg border border-white/[0.08] bg-[#0A0A0A] p-1 pl-2 sm:pl-2.5">
              <SparrowxCoinIcon className="size-4 shrink-0" />
              <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums">
                {data ? data.coins.toLocaleString("en-IN") : "—"}
              </span>
              <button
                type="button"
                onClick={() => setTopUp(true)}
                aria-label="Top up SparrowCoins"
                className="ml-0.5 sm:ml-1 inline-flex min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 sm:h-7 items-center justify-center gap-1 rounded-md bg-white px-2 sm:px-2.5 text-xs font-semibold text-black hover:bg-zinc-200 transition-colors cursor-pointer"
              >
                <Plus className="size-3.5" />
                <span className="hidden sm:inline">Top Up</span>
              </button>
            </div>

            <DashboardThemeToggle compact />

            <Button
              variant="ghost"
              size="icon"
              className="size-11 sm:size-9 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06]"
              onClick={signOut}
              disabled={leaving}
              aria-label="Log out"
            >
              {leaving ? <Loader2 className="size-4 animate-spin" /> : <LogOut className="size-4" />}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-7 sm:space-y-9 px-4 sm:px-8 py-6 sm:py-10 min-w-0">
        {authBanner && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-amber-500/40 bg-[#0A0805] p-3.5 sm:p-4 text-xs text-amber-100"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
              <span className="break-words">{authBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setAuthBanner(null)}
              aria-label="Dismiss authentication notice"
              className="grid size-9 sm:size-7 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/[0.06] hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {sessionExpired ? (
          <section className="rounded-2xl border border-amber-500/35 bg-[#050505] p-5 sm:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <p className="font-mono text-xs uppercase tracking-wider text-amber-400">Session Expired</p>
              <h1 className="text-lg sm:text-xl font-bold text-white">Sign in again to access your Client Area</h1>
              <p className="text-sm text-zinc-400">
                Your authentication session expired. Sign in again to restore your wallet, servers, invoices, and panel credentials.
              </p>
            </div>
            <Button asChild variant="ivory" className="min-h-[44px] sm:min-h-0 w-full sm:w-auto rounded-xl shrink-0">
              <a href={`/login?next=${encodeURIComponent("/game/dashboard")}`}>Sign In</a>
            </Button>
          </section>
        ) : (
          error && (
            <div className="rounded-xl border border-rose-500/35 bg-[#0A0505] p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-rose-300">
              <span className="min-w-0 break-words">{formatDashboardAuthNotice(errorText(error))}</span>
              <Button type="button" size="sm" variant="secondary" className="min-h-[44px] sm:min-h-0 w-full sm:w-auto" onClick={() => void refresh()}>
                Retry
              </Button>
            </div>
          )
        )}

        {banStatus?.user?.isBanned && (
          <section className="rounded-2xl border border-rose-500/45 bg-[#0A0505] p-4 sm:p-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1 min-w-0">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-rose-400">
                Account Banned / Restricted
              </p>
              <h2 className="font-display text-base font-bold text-white">
                Your Account Has Been Banned / Restricted
              </h2>
              <p className="text-xs text-zinc-300 break-words">
                Reason: <strong className="text-white">{banStatus.user.banReason || "Policy or anti-abuse violation"}</strong>
                {banStatus.user.bannedAt
                  ? ` · ${new Date(banStatus.user.bannedAt).toLocaleString("en-IN")}`
                  : ""}
              </p>
            </div>
            <a
              href={banStatus.discordInviteUrl || "https://discord.gg/JutnArETVD"}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[44px] sm:min-h-0 w-full sm:w-auto shrink-0 items-center justify-center gap-2 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400"
            >
              Appeal Ban on Discord <ExternalLink className="size-3.5" />
            </a>
          </section>
        )}

        {data?.isAdmin && showAdminPanel && <AdminControlPanel onClose={() => setShowAdminPanel(false)} />}

        <ServiceConfigGuard required={["pterodactyl", "pteroLiveUsage"]} compact />

        {/* Sleek Midnight-Black Account & Paymenter KPI Header */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 sm:p-7">
          {isLoading || !data ? (
            <Skeleton className="h-36 rounded-xl bg-black" />
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                  {data.user.avatarUrl ? (
                    <img
                      src={data.user.avatarUrl}
                      alt={`${data.user.username} avatar`}
                      width={56}
                      height={56}
                      className="size-12 sm:size-14 rounded-xl border border-white/15 object-cover shrink-0"
                    />
                  ) : (
                    <div className="grid size-12 sm:size-14 shrink-0 place-items-center rounded-xl border border-white/15 bg-black font-display text-lg sm:text-xl font-bold text-white">
                      {(data.user.globalName ?? data.user.username).slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="truncate text-lg sm:text-2xl font-bold text-white">
                        {data.user.globalName ?? data.user.username}
                      </h1>
                      <span
                        title="5-digit unique SparrowX Account UID"
                        className="inline-flex items-center rounded-md border border-white/10 bg-black px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-300 shrink-0"
                      >
                        UID #{normalizeFiveDigitUid(data.user.uid) ?? deriveFiveDigitUid(data.user.email)}
                      </span>
                      {billing?.memberStatus === "suspended" && (
                        <span className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-rose-300 shrink-0">
                          Suspended
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 font-mono text-xs text-zinc-400 truncate">{data.user.email}</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg border border-white/10 bg-black text-xs text-zinc-200 hover:border-white/25 hover:text-white"
                    onClick={() => setWorkspaceTab("deploy")}
                  >
                    <Rocket className="size-3.5" /> Deploy Server
                  </Button>
                  <Button
                    type="button"
                    variant="ivory"
                    size="sm"
                    className="min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg text-xs font-semibold"
                    onClick={() => setTopUp(true)}
                  >
                    <SparrowxCoinIcon className="size-3.5" /> Add Credits
                  </Button>
                </div>
              </div>

              {/* Clean Jet-Black KPI Tiles (Panel Sync Health visible to admins only) */}
              <div className={`grid grid-cols-2 gap-3.5 sm:gap-5 ${data?.isAdmin ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
                <button
                  type="button"
                  onClick={() => setWorkspaceTab("servers")}
                  className="min-w-0 rounded-xl border border-white/[0.08] bg-black p-4 sm:p-5 text-left transition-colors hover:border-white/20 cursor-pointer"
                >
                  <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 truncate">
                    Active Servers / Services
                  </p>
                  <p className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-white tabular-nums">
                    {servers ? `${onlineCount}/${totalServers}` : "—"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-emerald-400 truncate">
                    {activeServicesCount} active service{activeServicesCount === 1 ? "" : "s"}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setTopUp(true)}
                  className="min-w-0 rounded-xl border border-white/[0.08] bg-black p-4 sm:p-5 text-left transition-colors hover:border-white/20 cursor-pointer"
                >
                  <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 truncate">
                    Wallet Credits
                  </p>
                  <p className="mt-1.5 flex items-center gap-1.5 font-display text-xl sm:text-2xl font-bold text-white tabular-nums">
                    <SparrowxCoinIcon className="size-4 sm:size-5 shrink-0" />
                    <span className="truncate">{data.coins.toLocaleString("en-IN")}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                    ₹{data.coins.toLocaleString("en-IN")} · 1 Coin = ₹1
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setBillingTab("invoices");
                    setWorkspaceTab("billing");
                  }}
                  className={`min-w-0 rounded-xl border p-4 sm:p-5 text-left transition-colors cursor-pointer ${
                    unpaidCount > 0
                      ? "border-amber-500/40 bg-[#0A0805] hover:border-amber-400/60"
                      : "border-white/[0.08] bg-black hover:border-white/20"
                  }`}
                >
                  <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 truncate">
                    Unpaid Invoices / Due
                  </p>
                  <p
                    className={`mt-1.5 font-display text-xl sm:text-2xl font-bold tabular-nums ${
                      unpaidCount > 0 ? "text-amber-300" : "text-white"
                    }`}
                  >
                    {unpaidCount}
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                    {unpaidCount > 0
                      ? `₹${unpaidTotalInr.toLocaleString("en-IN")} unpaid`
                      : nextDueLabel
                        ? `Next due · ${nextDueLabel}`
                        : "All settled"}
                  </p>
                </button>

                {data?.isAdmin && (
                  <div className="min-w-0 rounded-xl border border-white/[0.08] bg-black p-4 sm:p-5 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 truncate">
                        Panel Sync Health
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleManualSync()}
                        disabled={isAnySyncing}
                        aria-label="Refresh panel sync status"
                        className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[10px] text-zinc-300 hover:border-white/25 hover:text-white transition-colors disabled:opacity-60 shrink-0 cursor-pointer"
                      >
                        <RefreshCw className={`size-3 ${isAnySyncing ? "animate-spin" : ""}`} />
                        <span className="hidden sm:inline">Refresh</span>
                      </button>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 min-w-0">
                      <span className={`size-2 rounded-full shrink-0 ${panelSyncState.dotClass}`} aria-hidden="true" />
                      <span className={`font-display text-lg sm:text-xl font-bold truncate ${panelSyncState.textClass}`}>
                        {panelSyncState.label}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-400">{panelSyncState.detail}</p>
                  </div>
                )}
              </div>

              {/* Clean Quick-Action Bar */}
              <div
                aria-label="Quick client actions"
                className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 border-t border-white/[0.08] pt-5"
              >
                <button
                  type="button"
                  onClick={() => setWorkspaceTab("deploy")}
                  className="flex min-h-[44px] sm:min-h-0 items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3 py-2.5 text-xs font-semibold text-white hover:border-white/25 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <Rocket className="size-3.5 text-zinc-300 shrink-0" />
                  <span className="truncate">Deploy New Server</span>
                </button>
                <a
                  href="/api/game/panel-sso?next=%2F"
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-[44px] sm:min-h-0 items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3 py-2.5 text-xs font-semibold text-white hover:border-white/25 hover:bg-white/[0.06] transition-colors"
                >
                  <ExternalLink className="size-3.5 text-zinc-300 shrink-0" />
                  <span className="truncate">Open Game Panel SSO</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setBillingTab("invoices");
                    setWorkspaceTab("billing");
                  }}
                  className="flex min-h-[44px] sm:min-h-0 items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3 py-2.5 text-xs font-semibold text-white hover:border-white/25 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <FileText className="size-3.5 text-zinc-300 shrink-0" />
                  <span className="truncate">Billing &amp; Invoices</span>
                  {unpaidCount > 0 && (
                    <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.2 font-mono text-[10px] text-amber-300 shrink-0">
                      {unpaidCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBillingTab("tickets");
                    setWorkspaceTab("billing");
                  }}
                  className="flex min-h-[44px] sm:min-h-0 items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3 py-2.5 text-xs font-semibold text-white hover:border-white/25 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <LifeBuoy className="size-3.5 text-zinc-300 shrink-0" />
                  <span className="truncate">Support</span>
                  {openTicketsCount > 0 && (
                    <span className="rounded-full border border-white/15 bg-white/[0.08] px-1.5 py-0.2 font-mono text-[10px] text-zinc-200 shrink-0">
                      {openTicketsCount}
                    </span>
                  )}
                </button>
              </div>

              {/* Slim Promo Row */}
              <div className="flex flex-col gap-3 border-t border-white/[0.07] pt-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex items-center gap-2 text-xs text-zinc-400">
                  <Gift className="size-3.5 shrink-0 text-zinc-300" />
                  <span>Have a promo code? Credit SparrowCoins instantly.</span>
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (promoCode.trim().length >= 3) quickPromo.mutate();
                  }}
                  className="flex flex-col min-[360px]:flex-row items-stretch min-[360px]:items-center gap-2 w-full sm:w-auto"
                >
                  <Input
                    placeholder="PROMO CODE"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                    className="h-11 sm:h-8 w-full sm:w-40 rounded-lg border-white/10 bg-black font-mono text-xs uppercase text-white placeholder:text-zinc-600"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    className="h-11 sm:h-8 shrink-0 rounded-lg border border-white/10 bg-black px-4 sm:px-3 text-xs text-zinc-200 hover:border-white/25 hover:text-white"
                    disabled={quickPromo.isPending || promoCode.trim().length < 3}
                  >
                    {quickPromo.isPending ? <Loader2 className="size-3.5 animate-spin" /> : "Claim"}
                  </Button>
                </form>
              </div>
            </div>
          )}
        </section>

        {/* Clean Horizontally Scrollable Workspace Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Game Client Area workspace sections"
          className="flex w-full sm:w-fit max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#050505] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = workspaceTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setWorkspaceTab(item.id)}
                className={`shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {item.badge ? (
                  <span
                    className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] font-bold ${
                      active
                        ? "bg-black/15 text-black"
                        : item.badgeTone === "amber"
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/35"
                          : "bg-white/[0.08] text-zinc-300"
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Active Tab Workspace */}
        {workspaceTab === "servers" && (
          <div className="space-y-8">
            <div className="grid gap-6 sm:gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] items-start">
              <div className="space-y-5 min-w-0">
                <div className="flex items-center gap-2 overflow-x-auto max-w-full pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <button
                    type="button"
                    onClick={() => setServerSubTab("servers")}
                    className={`shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 sm:py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      serverSubTab === "servers"
                        ? "border-white/25 bg-[#0A0A0A] text-white"
                        : "border-white/[0.08] bg-[#050505] text-zinc-400 hover:text-white"
                    }`}
                  >
                    <span>My Servers ({totalServers})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setServerSubTab("diagnostics")}
                    className={`shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 sm:py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      serverSubTab === "diagnostics"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        : "border-white/[0.08] bg-[#050505] text-zinc-400 hover:text-white"
                    }`}
                  >
                    <Wrench className="size-3.5 shrink-0" />
                    <span>Diagnostics &amp; Auto-Fix</span>
                  </button>
                </div>

                <DashboardSubscriptionLock
                  serviceName="SparrowX Game Hosting"
                  mode="overlay"
                  locked={Boolean(data && !data.isAdmin && servers && servers.length === 0)}
                  onChoosePlan={() => setWorkspaceTab("deploy")}
                  secondaryActionLabel="Add SparrowCoins"
                  onSecondaryAction={() => setTopUp(true)}
                >
                  {serverSubTab === "servers" ? (
                    <ServerList
                      onDiagnoseServer={(identifier) => {
                        setDiagServerIdentifier(identifier);
                        setServerSubTab("diagnostics");
                      }}
                    />
                  ) : (
                    <GameDiagnosticsPanel
                      servers={servers ?? []}
                      initialServerIdentifier={diagServerIdentifier}
                      onRefreshServers={() => {
                        void refresh();
                      }}
                    />
                  )}
                </DashboardSubscriptionLock>
              </div>

              {data ? <PanelCredentials panel={data.panel} /> : <Skeleton className="h-72 rounded-2xl bg-[#050505]" />}
            </div>
          </div>
        )}

        {workspaceTab === "deploy" && (
          <div className="space-y-8">
            {data && (
              <div id="game-deploy-plans" className="scroll-mt-20">
                <DeployPlans
                  coins={data.coins}
                  {...(deploy ? { initialPlanId: deploy } : {})}
                  selectedEgg={selectedDeployEgg}
                  onClearEgg={() => setSelectedDeployEgg(null)}
                  onNeedCoins={() => setTopUp(true)}
                />
              </div>
            )}
            <EggCatalogSection
              selectedEggId={selectedDeployEgg?.id ?? null}
              onSelectEgg={(egg) => {
                setSelectedDeployEgg(egg);
                toast.success(`${egg.name} selected for deployment`, {
                  description: `Pick a plan above to pre-configure ${egg.name} startup variables and deploy into Panel.`,
                });
                document.getElementById("game-deploy-plans")?.scrollIntoView({ behavior: "smooth" });
              }}
              onSelectDeployPlans={() =>
                document.getElementById("game-deploy-plans")?.scrollIntoView({ behavior: "smooth" })
              }
            />
          </div>
        )}

        {workspaceTab === "billing" && (
          <div className="space-y-6">
            {data && (
              <SubscriptionManager
                coins={data.coins}
                onOpenCoinStore={() => setTopUp(true)}
              />
            )}
            <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-6">
              <ClientBillingHub
                key={billingTab}
                initialTab={billingTab}
                serviceFilter="game"
                customerEmail={data?.user.email}
              />
            </div>
          </div>
        )}

        {workspaceTab === "ledger" && <Transactions />}

        {/* Acceptable Use & Anti-Abuse Policy Strip */}
        <section
          aria-label="Acceptable Use and Anti-Abuse Policy"
          className="rounded-2xl border border-white/[0.08] bg-[#050505] px-4 sm:px-5 py-4"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-xs text-zinc-400 min-w-0">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-400" />
              <p className="leading-relaxed">
                <strong className="text-zinc-200">Acceptable Use &amp; Anti-Abuse Policy:</strong>{" "}
                1 free server per person/network; strictly no crypto-mining, DDoS/flooding, proxy/tunnel abuse, or alt-accounts. Automated real-time suspension and permanent bans are enforced.
              </p>
            </div>
            <Link
              to="/free-hosting"
              className="inline-flex min-h-[44px] sm:min-h-0 items-center shrink-0 font-mono text-[11px] text-zinc-400 hover:text-white underline underline-offset-2"
            >
              Free Tier Rules
            </Link>
          </div>
        </section>

        <ServiceBillingDrawer
          state={billingDrawer}
          onClose={() => setBillingDrawer({ open: false })}
          serviceFilter="game"
          customerEmail={data?.user.email}
        />
      </main>

      {data && <TopUpDialog open={topUp} onOpenChange={setTopUp} demo={false} razorpay={data.integrations.razorpay} />}
      <AdminQuickClientInspector isAdmin={Boolean(data?.isAdmin)} />
      <Toaster theme={dashTheme} position="bottom-right" />
    </div>
  );
}
