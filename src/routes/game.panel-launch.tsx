import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { toast, Toaster } from "sonner";
import { Button } from "@/components/ui/button";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { getPanelLaunchContext, resetPanelPassword, revealPanelPassword } from "@/services/game/lib/portal.functions";

const searchSchema = z.object({
  next: z.string().optional(),
  mode: z.string().optional(),
  error: z.string().optional(),
  auth_error: z.string().optional(),
});

const DEFAULT_PANEL_URL = "https://game.panel.sparrowx.net";

function sanitizeNext(raw?: string): string {
  if (!raw) return "/";
  const t = raw.trim();
  if (
    !t.startsWith("/") ||
    t.startsWith("//") ||
    t.includes("\\") ||
    t.includes("..") ||
    t.includes("@") ||
    /[\r\n\t\0]/.test(t) ||
    !/^\/[a-zA-Z0-9/_.-]*(?:\?[a-zA-Z0-9_=&%-]*)?$/.test(t)
  ) {
    return "/";
  }
  return t;
}

function sanitizePanelBaseUrl(raw?: string): string {
  if (!raw) return DEFAULT_PANEL_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return DEFAULT_PANEL_URL;
    if (parsed.hostname === "sparrowx.net" || parsed.hostname.endsWith(".sparrowx.net")) {
      return `${parsed.protocol}//${parsed.host}`;
    }
    return DEFAULT_PANEL_URL;
  } catch {
    return DEFAULT_PANEL_URL;
  }
}

function formatPanelLaunchError(raw: unknown): string {
  const text =
    raw instanceof Error
      ? raw.message
      : typeof raw === "string"
        ? raw
        : "";
  const lower = text.toLowerCase();
  if (!text) return "Unable to complete panel authentication right now. Please try again.";
  if (lower.includes("unauthenticated") || lower.includes("401")) {
    return "Your session expired. Sign in again to access the Game Control Panel.";
  }
  if (lower.includes("rate_limit") || lower.includes("rate limit") || lower.includes("429") || lower.includes("too many")) {
    return "Too many panel launch requests. Please wait a minute and try again.";
  }
  if (lower.includes("account_banned") || lower.includes("banned") || lower.includes("restricted") || lower.includes("suspended")) {
    return "Your account is currently restricted from accessing the Game Control Panel.";
  }
  if (lower.includes("panel_account_not_linked")) {
    return "Your Game Panel account is not linked yet. Sync or reset your password below to link it.";
  }
  if (lower.includes("sso_unavailable") || lower.includes("sso_error")) {
    return "Automatic SSO login is temporarily unavailable. Use Direct Credential Assist below to sign in.";
  }
  if (lower.includes("server_forbidden") || lower.includes("forbidden") || lower.includes("403") || lower.includes("ownership")) {
    return "You do not have permission to access that server route.";
  }
  if (lower.includes("redirect") || lower.includes("origin")) {
    return "Invalid redirect destination blocked for security.";
  }
  const stripped = text
    .replace(/^[A-Z0-9_]+:\s*/i, "")
    .replace(/https?:\/\/\S+/gi, "[panel]")
    .replace(/\s+/g, " ")
    .trim();
  if (
    !stripped ||
    stripped.length > 180 ||
    /stack|trace|select\s+|syntaxerror|typeerror|pterodactyl|proxmox|sudo\s+|\/etc\/sparrowx|http\s*(?:401|403|500|502|503)/i.test(stripped)
  ) {
    return "Panel authentication encountered an error. Please retry or open the panel from Client Area.";
  }
  return stripped;
}

import { buildNoIndexHead } from "@/services/platform/lib/seo-profiles";

export const Route = createFileRoute("/game/panel-launch")({
  head: () =>
    buildNoIndexHead(
      "Launching Game Panel — SparrowX Game Hosting",
      "Authenticating your single sign-on session for the SparrowX Game Server Control Panel.",
      "/logos/sparrowx-main.png",
    ),
  validateSearch: searchSchema,
  component: PanelLaunchPage,
});

function PanelLaunchPage() {
  const { next, error: queryError, auth_error: authError } = Route.useSearch();
  const safeNext = sanitizeNext(next);
  const navigate = useNavigate();
  const { resolvedTheme: dashTheme } = useDashboardTheme(true);
  const [revealedPass, setRevealedPass] = useState<string | null>(null);
  const [syncedUsername, setSyncedUsername] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const infoQ = useQuery({
    queryKey: ["game-panel-launch-context"],
    queryFn: () => getPanelLaunchContext(),
    retry: false,
  });

  useEffect(() => {
    if (infoQ.error instanceof Error && infoQ.error.message.includes("UNAUTHENTICATED")) {
      navigate({ to: "/game" });
    }
  }, [infoQ.error, navigate]);

  const revealMut = useMutation({
    mutationFn: () => revealPanelPassword(),
    onSuccess: (pw) => setRevealedPass(pw),
    onError: (e) => toast.error(formatPanelLaunchError(e)),
  });

  const resetMut = useMutation({
    mutationFn: () => resetPanelPassword({ data: {} }),
    onMutate: () => setResetNotice(null),
    onSuccess: (res) => {
      const nextPassword = typeof res === "string" ? res : res.password;
      const nextUsername = typeof res === "string" ? null : res.username;
      setRevealedPass(nextPassword);
      if (nextUsername) setSyncedUsername(nextUsername);
      setResetNotice({ tone: "success", text: "Panel password reset & synced live." });
      toast.success("Panel password reset & synced live");
    },
    onError: (e) => {
      const msg = formatPanelLaunchError(e);
      setResetNotice({ tone: "error", text: msg });
      toast.error(msg);
    },
  });

  const info = infoQ.data;
  const pteroLinked = info?.pteroLinked ?? Boolean(syncedUsername);
  const displayUsername = syncedUsername ?? info?.username ?? info?.email ?? "";
  const safeBaseUrl = sanitizePanelBaseUrl(info?.panelUrl);
  const targetPanelUrl = `${safeBaseUrl}${safeNext === "/" ? "" : safeNext}`;
  const bannerError = queryError || authError || (infoQ.error ? formatPanelLaunchError(infoQ.error) : null);

  const copyValue = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(`${label} copied to clipboard`);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      toast.error("Copy failed — copy manually");
    }
  };

  const copyPasswordAndLaunch = async () => {
    try {
      const pw = revealedPass ?? (await revealPanelPassword());
      setRevealedPass(pw);
      await navigator.clipboard.writeText(pw);
      toast.success("Panel password copied — opening Game Control Panel");
    } catch {
      toast.info("Opening Game Control Panel");
    }
    window.open(targetPanelUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <div
      data-dash-theme={dashTheme}
      className="theme-dashboard spx-dash-root min-h-screen overflow-x-clip bg-[#000000] text-white px-3 sm:px-4 py-6 sm:py-12"
    >
      <div className="mx-auto max-w-2xl">
        <div className="mb-5 sm:mb-6 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX logo"
              width={28}
              height={28}
              className="size-7 object-contain shrink-0"
            />
            <Button
              asChild
              variant="outline"
              size="sm"
              className="min-h-[44px] sm:min-h-0 border-white/[0.1] bg-[#0A0A0A] text-zinc-200 hover:bg-white/[0.08] hover:text-white"
            >
              <Link to="/game/dashboard">
                <ArrowLeft className="size-4" /> Back to Client Area
              </Link>
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-emerald-400">
              <ShieldCheck className="size-3.5" /> Panel Access
            </span>
            <DashboardThemeToggle compact />
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <div className="flex size-11 sm:size-12 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-[#0A0A0A] text-zinc-200">
              <Terminal className="size-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                Game Control Panel Bridge
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-zinc-400">
                {info?.ssoReady
                  ? "Signed auto-login SSO bridge is online. Continue directly into your panel session."
                  : "Direct Credential Assist is ready while the host SSO bridge initializes."}
              </p>
            </div>
          </div>

          {bannerError && (
            <div
              role="alert"
              className="mt-5 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-[#0A0505] p-4 text-xs text-rose-200"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-400" />
                <span className="break-words">{formatPanelLaunchError(bannerError)}</span>
              </div>
              {infoQ.error && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="min-h-[44px] sm:min-h-0 sm:h-7 w-full sm:w-auto rounded-lg border border-white/10 bg-[#0A0A0A] text-xs text-white"
                  onClick={() => void infoQ.refetch()}
                >
                  Retry
                </Button>
              )}
            </div>
          )}

          {infoQ.isLoading ? (
            <div className="mt-8 flex items-center justify-center gap-3 py-8 text-sm text-zinc-400">
              <Loader2 className="size-5 animate-spin text-zinc-400" /> Loading your panel identity...
            </div>
          ) : info ? (
            <div className="mt-6 space-y-4">
              <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5 sm:p-4 space-y-3.5 sm:space-y-3">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2 border-b border-white/[0.08] pb-2.5 min-w-0">
                  <span className="text-xs font-medium uppercase tracking-wider text-zinc-500 shrink-0">
                    Target Panel Route
                  </span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-xs text-zinc-200 break-all">{targetPanelUrl}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="size-9 sm:size-auto sm:h-7 sm:px-2 shrink-0 text-zinc-400 hover:text-white"
                      onClick={() => copyValue("url", targetPanelUrl, "Panel URL")}
                      aria-label="Copy panel URL"
                    >
                      {copiedKey === "url" ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-zinc-400">Panel Account Status</span>
                  {pteroLinked ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                      <Check className="size-3" /> Linked in Game Panel
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                      Not Created in Panel Yet
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2 min-w-0">
                  <span className="text-xs text-zinc-400 shrink-0">Panel Username / Email</span>
                  <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                    <code className="min-w-0 flex-1 sm:flex-none rounded bg-black border border-white/[0.08] px-2.5 py-1.5 sm:py-1 font-mono text-xs text-white break-all select-all">
                      {displayUsername}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="size-11 sm:size-auto sm:h-7 sm:px-2 shrink-0 text-zinc-400 hover:text-white"
                      onClick={() => copyValue("user", displayUsername, "Username")}
                      aria-label="Copy panel username"
                    >
                      {copiedKey === "user" ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2 min-w-0">
                  <span className="flex items-center gap-1.5 text-xs text-zinc-400 shrink-0">
                    <KeyRound className="size-3.5" /> Panel Password
                  </span>
                  <div className="flex items-center gap-1 min-w-0 max-w-full">
                    <code className="min-w-0 flex-1 sm:flex-none rounded bg-black border border-white/[0.08] px-2.5 py-1.5 sm:py-1 font-mono text-xs text-white break-all select-all">
                      {revealedPass ?? (pteroLinked ? "••••••••••••••••" : "Pending panel sync")}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="size-11 sm:size-auto sm:h-7 sm:px-2 shrink-0 text-zinc-400 hover:text-white"
                      onClick={() => (revealedPass ? setRevealedPass(null) : revealMut.mutate())}
                      disabled={revealMut.isPending}
                      aria-label={revealedPass ? "Hide password" : "Reveal password"}
                    >
                      {revealMut.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : revealedPass ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Eye className="size-3.5" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="size-11 sm:size-auto sm:h-7 sm:px-2 shrink-0 text-zinc-400 hover:text-white"
                      onClick={() => resetMut.mutate()}
                      disabled={resetMut.isPending}
                      title="Reset & sync new password"
                      aria-label="Reset and sync new password"
                    >
                      {resetMut.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                    </Button>
                    {revealedPass && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="size-11 sm:size-auto sm:h-7 sm:px-2 shrink-0 text-zinc-400 hover:text-white"
                        onClick={() => copyValue("pass", revealedPass, "Password")}
                        aria-label="Copy password"
                      >
                        {copiedKey === "pass" ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                      </Button>
                    )}
                  </div>
                </div>
                {resetNotice && (
                  <div
                    role={resetNotice.tone === "error" ? "alert" : "status"}
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      resetNotice.tone === "success"
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                        : "border-rose-500/35 bg-[#0A0505] text-rose-200"
                    }`}
                  >
                    {resetNotice.text}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:gap-3 sm:grid-cols-2">
                {info.ssoReady ? (
                  <Button
                    asChild
                    size="lg"
                    className="min-h-[44px] w-full rounded-xl bg-white text-black font-semibold hover:bg-zinc-200 sm:col-span-2"
                  >
                    <a href={`/api/game/panel-sso?next=${encodeURIComponent(safeNext)}`}>
                      <ShieldCheck className="size-4 shrink-0" /> Auto-Login Into Game Panel <ExternalLink className="size-4 shrink-0" />
                    </a>
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="lg"
                      className="min-h-[44px] w-full rounded-xl bg-white text-black font-semibold hover:bg-zinc-200"
                      onClick={copyPasswordAndLaunch}
                    >
                      <Copy className="size-4 shrink-0" /> Copy Password &amp; Open Panel
                    </Button>
                    <Button
                      asChild
                      size="lg"
                      variant="outline"
                      className="min-h-[44px] w-full rounded-xl border-white/[0.12] bg-[#0A0A0A] text-white hover:bg-white/[0.08]"
                    >
                      <a href={targetPanelUrl} target="_blank" rel="noreferrer">
                        Open Game Panel <ExternalLink className="size-4 shrink-0" />
                      </a>
                    </Button>
                  </>
                )}
              </div>

              {!pteroLinked && info.syncError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-[#0A0505] p-3.5 text-xs text-rose-200">
                  <RefreshCw className="mt-0.5 size-4 shrink-0 text-rose-400" />
                  <span className="break-words">{formatPanelLaunchError(info.syncError)}</span>
                </div>
              )}

              {!info.ssoReady && info.mode === "live" && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-[#0A0805] p-3.5 text-xs text-amber-200">
                  <RefreshCw className="mt-0.5 size-4 shrink-0 text-amber-400" />
                  <span>
                    Use <strong>Copy Password &amp; Open Panel</strong> above to sign in to the panel.
                  </span>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
      <Toaster theme={dashTheme} position="bottom-right" richColors />
    </div>
  );
}
