import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, ExternalLink, Gift, Loader2, LogOut, Plus, ShieldCheck, Wrench } from "lucide-react";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { getSessionSummary, logout, redeemPromo } from "@/lib/portal.functions";
import { clearSessionToken, issueSignedSessionToken } from "@/lib/advanced-features";
import { checkMasterSsoStatus, clearMasterSsoSession } from "@/lib/developer-connection";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "@/lib/user-uid";
import { PanelCredentials } from "@/components/dashboard/PanelCredentials";
import { TopUpDialog } from "@/components/dashboard/TopUpDialog";
import { DeployPlans } from "@/components/dashboard/DeployPlans";
import { EggCatalogSection } from "@/components/dashboard/EggCatalogSection";
import { AdminControlPanel } from "@/components/dashboard/AdminControlPanel";
import { GameDiagnosticsPanel } from "@/components/dashboard/GameDiagnosticsPanel";
import { ServerList } from "@/components/dashboard/ServerList";
import { SubscriptionManager } from "@/components/dashboard/SubscriptionManager";
import { Transactions } from "@/components/dashboard/Transactions";
import { DashboardSubscriptionLock } from "@/components/DashboardSubscriptionLock";
import { ServiceConfigGuard } from "@/components/ui/NotConfiguredNotice";
import {
  errorText,
  isUnauthenticatedError,
  useDashboard,
  useRefreshAll,
  useServers,
} from "@/components/dashboard/hooks";
import type { EggCatalogItem } from "@/routes/api/game/eggs-catalog";

export const Route = createFileRoute("/game/dashboard")({
  ssr: false,
  validateSearch: (
    s: Record<string, unknown>,
  ): {
    deploy?: string | undefined;
    egg?: string | undefined;
    section?: "games" | "applications" | "generic" | undefined;
    auth_error?: string | undefined;
  } => ({
    deploy: typeof s.deploy === "string" && /^[a-z0-9-]{1,40}$/.test(s.deploy) ? s.deploy : undefined,
    egg: typeof s.egg === "string" && s.egg.trim().length > 0 ? s.egg.trim().slice(0, 80) : undefined,
    section:
      s.section === "games" || s.section === "applications" || s.section === "generic"
        ? s.section
        : undefined,
    auth_error: typeof s.auth_error === "string" ? s.auth_error.slice(0, 200) : undefined,
  }),
  beforeLoad: async ({ search }) => {
    // Only trust a real server-verified HttpOnly session (`spx_master_sso`).
    // Never allow a stale localStorage/client token to enter the dashboard without server auth.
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
      const nextTarget = `/game/dashboard${nextParams.toString() ? `?${nextParams.toString()}` : ""}`;
      throw redirect({
        href: `/login?next=${encodeURIComponent(nextTarget)}`,
      });
    }
  },
  head: () => ({
    meta: [
      { title: "Client Area — SparrowX Game Hosting" },
      { name: "description", content: "Manage your SparrowX game servers, subscriptions, SparrowCoins wallet, and Pterodactyl panel credentials." },
      { name: "robots", content: "noindex, nofollow" },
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
    <div className="theme-dashboard grid min-h-screen place-items-center bg-background">
      <Loader2 className="size-6 animate-spin text-sheen" />
    </div>
  ),
  component: GameDashboard,
});

function GameDashboard() {
  const { deploy, egg: initialEggQuery, section: initialSection } = Route.useSearch();
  const { data, isLoading, error } = useDashboard();
  const { data: servers } = useServers();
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
  const [topUp, setTopUp] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [promoCode, setPromoCode] = useState("");
  const [selectedDeployEgg, setSelectedDeployEgg] = useState<EggCatalogItem | null>(null);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [serverWorkspaceTab, setServerWorkspaceTab] = useState<"servers" | "diagnostics">("servers");
  const [diagServerIdentifier, setDiagServerIdentifier] = useState<string | null>(null);
  const qc = useQueryClient();
  const refresh = useRefreshAll();
  const navigate = useNavigate();

  // Auto-select the egg passed from the /game landing page (?egg=...) and scroll straight to its 5 smart plans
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
      toast.success(`+${res.added} SparrowCoins credited`, { description: `New wallet balance: ${res.coins.toLocaleString("en-IN")} coins` });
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
    if (sessionExpired) {
      clearSessionToken();
    }
  }, [sessionExpired]);

  const onlineCount = servers?.filter((s) => s.status === "ONLINE").length ?? 0;

  return (
    <div className="theme-dashboard min-h-screen bg-background text-foreground">
      <div className="pointer-events-none fixed inset-x-0 top-0 h-[360px] bg-gradient-to-b from-sky-500/8 to-transparent" />
      <header className="sticky top-0 z-40 border-b border-border bg-[#05060a]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-5 py-3">
          <Link to="/game" search={{}} className="flex items-center gap-2.5">
            <img src="/sparrowx-logo.png" alt="SparrowX logo" width={34} height={34} className="size-8.5 object-contain shrink-0 drop-shadow-[0_4px_12px_rgba(255,255,255,0.22)]" />
            <span className="hidden font-display text-sm font-bold tracking-[0.18em] sm:block">SPARROWX</span>
            <span className="rounded-md bg-primary/20 px-2 py-0.5 font-mono text-[10px] text-sheen">CLIENT AREA</span>
          </Link>
          <div className="flex items-center gap-2">
            {data?.isAdmin && (
              <Button
                type="button"
                variant={showAdminPanel ? "ivory" : "secondary"}
                size="sm"
                className={`h-9 rounded-full px-3.5 ${
                  showAdminPanel
                    ? "font-semibold"
                    : "border border-emerald-400/45 text-emerald-200 hover:bg-emerald-500/15"
                }`}
                onClick={() => setShowAdminPanel((v) => !v)}
              >
                <ShieldCheck className="size-4 text-emerald-400" />
                <span>{showAdminPanel ? "Back to Client Area" : "Admin Console"}</span>
              </Button>
            )}
            <Button asChild variant="secondary" size="sm" className="hidden h-9 rounded-full px-3.5 sm:inline-flex border border-sky-400/35 text-sky-200 hover:bg-sky-500/15">
              <Link to="/free-hosting">
                <Gift className="size-4 text-sky-400" /> Free Hosting
              </Link>
            </Button>
            <Button asChild variant="secondary" size="sm" className="hidden h-9 rounded-full px-3.5 sm:inline-flex">
              <a href="https://php.sparrowx.net" target="_blank" rel="noreferrer">
                <Database className="size-4 text-sky-400" /> phpMyAdmin <ExternalLink className="size-3.5" />
              </a>
            </Button>
            <Button asChild variant="secondary" size="sm" className="hidden h-9 rounded-full px-3.5 sm:inline-flex">
              <a href="/api/game/panel-sso?next=%2F" target="_blank" rel="noreferrer">
                <ShieldCheck className="size-4 text-emerald-400" /> Panel Auto-Login <ExternalLink className="size-3.5" />
              </a>
            </Button>
            <div className="flex items-center gap-1.5 rounded-full border border-[#A5B4FC]/30 bg-card p-1 pl-2.5 glow-discord">
              <SparrowxCoinIcon className="size-5" />
              <span className="font-mono text-sm font-semibold">{data ? data.coins.toLocaleString("en-IN") : "—"}</span>
              <span className="hidden text-[10px] text-muted-foreground sm:inline">· 1 Coin = ₹1</span>
              <Button size="sm" variant="discord" className="ml-1 h-7 rounded-full px-3" onClick={() => setTopUp(true)}>
                <Plus /> <span className="hidden sm:inline">Top Up</span>
              </Button>
            </div>
            <Button variant="ghost" size="icon" onClick={signOut} disabled={leaving} aria-label="Log out">
              {leaving ? <Loader2 className="animate-spin" /> : <LogOut />}
            </Button>
          </div>
        </div>
      </header>

      <main className="relative mx-auto max-w-7xl space-y-6 px-5 py-8">
        {sessionExpired ? (
          <section className="rounded-3xl border border-amber-500/35 bg-amber-500/10 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1.5">
              <p className="font-mono text-xs uppercase tracking-wider text-amber-300">Session Expired</p>
              <h1 className="text-xl font-bold text-white">Sign in again to access your Client Area</h1>
              <p className="text-sm text-zinc-300">
                Your SparrowX authentication cookie expired or was rotated after a server update. Sign in again to restore your wallet, servers, and panel credentials.
              </p>
            </div>
            <Button asChild variant="ivory" className="rounded-xl shrink-0">
              <a href={`/login?next=${encodeURIComponent("/game/dashboard")}`}>Sign In to Client Area</a>
            </Button>
          </section>
        ) : (
          error && (
            <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-destructive">
              <span>{errorText(error)}</span>
              <Button type="button" size="sm" variant="secondary" onClick={() => void refresh()}>
                Retry
              </Button>
            </div>
          )
        )}

        {banStatus?.user?.isBanned && (
          <section className="rounded-3xl border border-rose-500/50 bg-rose-950/35 p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                Account Banned / Restricted
              </p>
              <h2 className="font-display text-lg font-bold text-white">
                Your Account Has Been Banned / Restricted
              </h2>
              <p className="text-xs text-rose-100/90">
                Reason: <strong>{banStatus.user.banReason || "Policy or anti-abuse violation"}</strong>
                {banStatus.user.bannedAt
                  ? ` · ${new Date(banStatus.user.bannedAt).toLocaleString("en-IN")}`
                  : ""}
              </p>
            </div>
            <a
              href={banStatus.discordInviteUrl || "https://discord.gg/JutnArETVD"}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400"
            >
              Appeal Ban on Discord <ExternalLink className="size-3.5" />
            </a>
          </section>
        )}

        {data?.isAdmin && showAdminPanel && <AdminControlPanel />}

        <ServiceConfigGuard required={["pterodactyl", "pteroLiveUsage"]} compact />

        <div className="grid gap-6 lg:grid-cols-[1.45fr_1fr]">
          <section className="surface-3d rim-sheen relative flex flex-col justify-between overflow-hidden rounded-3xl p-6">
            <div className="pointer-events-none absolute -right-20 -top-20 size-64 rounded-full bg-primary/30 blur-3xl" />
            {isLoading || !data ? (
              <Skeleton className="h-44 rounded-2xl bg-background/40" />
            ) : (
              <div className="relative space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    {data.user.avatarUrl ? (
                      <img src={data.user.avatarUrl} alt={`${data.user.username} avatar`} width={64} height={64} className="size-16 rounded-2xl ring-2 ring-sheen/60" />
                    ) : (
                      <div className="grid size-16 place-items-center rounded-2xl bg-primary/25 ring-2 ring-sheen/60 font-display text-2xl font-bold text-white">
                        {(data.user.globalName ?? data.user.username).slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">SparrowX Google Client Area</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <h1 className="truncate text-2xl font-bold">{data.user.globalName ?? data.user.username}</h1>
                        <span
                          title="5-digit unique SparrowX Account UID"
                          className="inline-flex items-center rounded-md border border-sheen/40 bg-sheen/10 px-2 py-0.5 font-mono text-xs font-bold text-sheen"
                        >
                          UID #{normalizeFiveDigitUid(data.user.uid) ?? deriveFiveDigitUid(data.user.email)}
                        </span>
                      </div>
                      <p className="font-mono text-sm text-sheen">{data.user.email}</p>
                    </div>
                  </div>
                  <Button type="button" variant="ivory" className="rounded-xl" onClick={() => setTopUp(true)}>
                    <SparrowxCoinIcon className="size-4" /> Add SparrowCoins
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: "Active servers", value: servers?.length ?? "—", coin: false },
                    { label: "Online nodes", value: servers ? onlineCount : "—", coin: false },
                    { label: "SparrowCoins", value: data.coins.toLocaleString("en-IN"), coin: true },
                    { label: "INR Value", value: `₹${data.coins.toLocaleString("en-IN")}`, coin: false },
                  ].map((s) => (
                    <div key={s.label} className="rounded-2xl border border-border bg-background/45 p-3">
                      <p className="flex items-center gap-1.5 font-display text-xl font-bold">
                        {s.coin && <SparrowxCoinIcon className="size-5" />}
                        <span>{s.value}</span>
                      </p>
                      <p className="text-[11px] text-muted-foreground">{s.label}</p>
                    </div>
                  ))}
                </div>

                <div className="rounded-2xl border border-border bg-background/45 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Gift className="size-3.5 text-sheen" /> Redeem SparrowCoins Promo
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Instant credit · 1 Coin = ₹1
                      </p>
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (promoCode.trim().length >= 3) quickPromo.mutate();
                      }}
                      className="flex items-center gap-2"
                    >
                      <Input
                        placeholder="PROMO CODE"
                        value={promoCode}
                        onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                        className="h-9 w-40 bg-background/60 font-mono text-xs uppercase"
                      />
                      <Button type="submit" size="sm" variant="secondary" disabled={quickPromo.isPending || promoCode.trim().length < 3}>
                        {quickPromo.isPending ? <Loader2 className="size-3.5 animate-spin" /> : "Claim"}
                      </Button>
                    </form>
                  </div>
                </div>
              </div>
            )}
          </section>
          {data ? <PanelCredentials panel={data.panel} /> : <Skeleton className="h-72 rounded-3xl bg-card" />}
        </div>

        <DashboardSubscriptionLock
          serviceName="SparrowX Game Hosting"
          mode="overlay"
          locked={Boolean(data && !data.isAdmin && servers && servers.length === 0)}
          onChoosePlan={() =>
            document.getElementById("game-deploy-plans")?.scrollIntoView({ behavior: "smooth" })
          }
          secondaryActionLabel="Add SparrowCoins"
          onSecondaryAction={() => setTopUp(true)}
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setServerWorkspaceTab("servers")}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  serverWorkspaceTab === "servers"
                    ? "border-sheen/60 bg-primary/20 text-white"
                    : "border-border bg-card/60 text-muted-foreground hover:text-white"
                }`}
              >
                <span>My Servers ({servers?.length ?? 0})</span>
              </button>
              <button
                type="button"
                onClick={() => setServerWorkspaceTab("diagnostics")}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  serverWorkspaceTab === "diagnostics"
                    ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
                    : "border-border bg-card/60 text-muted-foreground hover:text-white"
                }`}
              >
                <Wrench className="size-3.5" />
                <span>Diagnostics &amp; Auto-Fix</span>
              </button>
            </div>

            {serverWorkspaceTab === "servers" ? (
              <ServerList
                onDiagnoseServer={(identifier) => {
                  setDiagServerIdentifier(identifier);
                  setServerWorkspaceTab("diagnostics");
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
          </div>
        </DashboardSubscriptionLock>
        {data && (
          <SubscriptionManager
            coins={data.coins}
            onOpenCoinStore={() => setTopUp(true)}
          />
        )}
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
        <Transactions />

        <section
          aria-label="SparrowX Security & Cloud Ecosystem"
          className="surface-3d rim-sheen rounded-3xl border border-border p-6"
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-sheen">
                Connected SparrowX Ecosystem
              </p>
              <h2 className="text-lg font-bold">
                Need Edge WAF DDoS Protection or Managed Cloud Databases?
              </h2>
              <p className="text-xs text-muted-foreground max-w-2xl">
                Protect external dedicated/VPS game nodes on SparrowX Shield, manage Linux firewall agents on NetSec, or provision low-latency PostgreSQL databases on SparrowX Cloud DB.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button asChild variant="secondary" size="sm" className="rounded-xl">
                <a href="https://sec.sparrowx.net" target="_blank" rel="noreferrer">
                  <ShieldCheck className="size-4 text-emerald-400" /> SparrowX Shield <ExternalLink className="size-3.5" />
                </a>
              </Button>
              <Button asChild variant="secondary" size="sm" className="rounded-xl">
                <a href="https://netsec.sparrowx.net/login?sso=master" target="_blank" rel="noreferrer">
                  NetSec Firewall Panel <ExternalLink className="size-3.5" />
                </a>
              </Button>
              <Button asChild variant="secondary" size="sm" className="rounded-xl">
                <a href="https://sparrowx.net">
                  SparrowX Cloud
                </a>
              </Button>
            </div>
          </div>
        </section>
      </main>

      {data && <TopUpDialog open={topUp} onOpenChange={setTopUp} demo={false} razorpay={data.integrations.razorpay} />}
      <Toaster theme="dark" position="bottom-right" />
    </div>
  );
}
