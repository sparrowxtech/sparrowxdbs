import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Gamepad2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { FreeServiceAdSense } from "@/services/platform/lib/adsense";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { buildMasterHref } from "@/services/platform/lib/routing";
import { IAAS_ONLY_REVIEW_MODE, resolveComplianceRedirectTarget } from "@/services/security/lib/compliance-mode";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";
import {
  OAuthSignInButtons,
  buildDiscordLoginHref,
} from "@/services/auth/components/GoogleSignInButton";
import { AdminQuickClientInspector } from "@/services/support/components/AdminQuickClientInspector";

export const Route = createFileRoute("/free-hosting")({
  beforeLoad: () => {
    if (IAAS_ONLY_REVIEW_MODE) {
      const target = resolveComplianceRedirectTarget();
      if (target.href) throw redirect({ href: target.href });
      throw redirect({ to: "/", replace: true });
    }
  },
  head: () => ({
    meta: [
      { title: "Free Discord Bot & Minecraft Hosting (Batch #1) — SparrowX" },
      {
        name: "description",
        content:
          "Claim a free Discord bot (Node.js / Python) or Minecraft (Paper / Vanilla) server with instant Control Panel access, DDoS protection, and zero credit card required.",
      },
      {
        name: "keywords",
        content:
          "free discord bot hosting, free minecraft server hosting, free papermc server, free nodejs discord bot host, free python bot hosting, sparrowx free hosting",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX Free Hosting" },
      { property: "og:title", content: "Free Discord Bot & Minecraft Hosting (Batch #1) — SparrowX" },
      {
        property: "og:description",
        content:
          "Claim a free Discord bot or Minecraft server on SparrowX with instant Control Panel access and DDoS protection.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://free.sparrowx.net/" },
      { property: "og:image", content: "https://sparrowx.net/sparrowx-logo.png" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "512" },
      { property: "og:image:height", content: "512" },
      { property: "og:image:alt", content: "SparrowX Free Discord Bot & Minecraft Hosting (Batch #1)" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Free Discord Bot & Minecraft Hosting (Batch #1) — SparrowX" },
      {
        name: "twitter:description",
        content:
          "Deploy a free Discord bot or Minecraft server with instant Control Panel access and DDoS protection.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/sparrowx-logo.png" },
      { name: "twitter:image:alt", content: "SparrowX Free Discord Bot & Minecraft Hosting (Batch #1)" },
    ],
    links: [
      { rel: "canonical", href: "https://free.sparrowx.net/" },
      { rel: "alternate", hrefLang: "en", href: "https://free.sparrowx.net/" },
      { rel: "alternate", hrefLang: "x-default", href: "https://free.sparrowx.net/" },
      { rel: "icon", href: "/sparrowx-logo.png", type: "image/png" },
      { rel: "shortcut icon", href: "/sparrowx-logo.png" },
      { rel: "apple-touch-icon", href: "/sparrowx-logo.png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Service",
              name: "SparrowX Free Discord Bot & Minecraft Hosting (Batch #1)",
              serviceType: "Free Discord Bot and Minecraft Server Hosting",
              url: "https://free.sparrowx.net/",
              description:
                "Free Discord bot (Node.js / Python) and Minecraft (Paper / Vanilla) server slots with instant Control Panel access.",
              provider: {
                "@type": "Organization",
                name: "SparrowX Technologies",
                url: "https://sparrowx.net/",
              },
              offers: {
                "@type": "Offer",
                price: "0",
                priceCurrency: "INR",
                availability: "https://schema.org/InStock",
              },
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Game Hosting", item: "https://sparrowx.net/game" },
                { "@type": "ListItem", position: 3, name: "Free Hosting", item: "https://sparrowx.net/free-hosting" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: FreeHostingPage,
});

interface FreePlanView {
  id: string;
  name: string;
  enabled: boolean;
  ramMb: number;
  cpuPercent: number;
  diskMb: number;
  databasesLimit: number;
  backupsLimit: number;
  allocationsLimit: number;
  ioWeight: number;
  slotCap: number;
  usedSlots: number;
  availableSlots: number;
  slotsFull: boolean;
  allowedEggs: Array<{ nestId: number; eggId: number; label: string }>;
}

interface ExistingServerView {
  subscriptionId: string;
  pteroServerId: number | null;
  freePlanId: string;
  planName: string;
  status: "active" | "expired" | "cancelled";
  expiresAt: string;
  graceDeleteAt: string | null;
  suspendedReason: string | null;
  hibernatedAt?: string | null;
  hibernateReason?: string | null;
}

interface FreeStatusPayload {
  ok: true;
  enabled: boolean;
  batchLabel: string;
  globalCap: number;
  usedSlots: number;
  availableSlots: number;
  slotsFull: boolean;
  renewalDays: number;
  graceDeleteDays: number;
  idleSleepMinutes: number;
  loginInactivityHours?: number;
  inactivityDeleteDays?: number;
  autoHibernateEmpty?: boolean;
  discordInviteUrl: string;
  discordOAuthConfigured: boolean;
  panelUrl: string;
  upgradeBannerText: string;
  motdBranding: string;
  nodeCount: number;
  plans: FreePlanView[];
  user: {
    email: string;
    emailVerified: boolean;
    discordLinked: boolean;
    discordUsername: string | null;
    inDiscordGuild: boolean;
    isBanned: boolean;
    banReason: string | null;
    bannedAt: string | null;
    requireVerifiedEmail: boolean;
    requireDiscordOauth: boolean;
    requireDiscordGuild: boolean;
    freePanelAccount?: { username: string | null; hasPassword: boolean } | null;
    existingFreeServer: ExistingServerView | null;
  } | null;
}

interface FreeCredentialsState {
  panelUrl: string;
  email: string;
  username: string;
  password: string;
}

function formatCountdown(iso: string): string {
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return "Expired — renew now";
  const hours = Math.floor(diff / 3600_000);
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return days > 0 ? `${days}d ${remHours}h remaining` : `${Math.max(1, remHours)}h remaining`;
}

function formatDiskGb(mb: number): string {
  const gb = mb / 1024;
  return Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`;
}

function fnv1aHex(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0").repeat(4);
}

async function computeDeviceFingerprint(): Promise<string | undefined> {
  if (typeof window === "undefined") return undefined;
  try {
    let webglRenderer = "";
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
      if (gl && "getExtension" in gl) {
        const dbg = (gl as WebGLRenderingContext).getExtension("WEBGL_debug_renderer_info");
        if (dbg) {
          webglRenderer = String(
            (gl as WebGLRenderingContext).getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "",
          );
        }
      }
    } catch {
      // ignore WebGL unavailable
    }

    const parts = [
      window.screen?.width ?? 0,
      window.screen?.height ?? 0,
      window.screen?.colorDepth ?? 0,
      Intl.DateTimeFormat().resolvedOptions().timeZone || "",
      navigator.hardwareConcurrency ?? 0,
      navigator.language || "",
      navigator.platform || "",
      webglRenderer,
    ].join("|");

    if (window.crypto?.subtle?.digest) {
      const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts));
      return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
    }
    return fnv1aHex(parts);
  } catch {
    return undefined;
  }
}

interface FreeHostingAlert {
  title: string;
  detail: string;
  tone: "rose" | "amber";
}

function classifyFreeHostingError(
  httpStatus: number,
  code?: string,
  rawMessage?: string,
): FreeHostingAlert {
  const normalizedCode = (code || "").toUpperCase();
  const cleanMsg = (rawMessage || "")
    .replace(/^[A-Z0-9_]+:\s*/i, "")
    .replace(/https?:\/\/\S+/gi, "[panel]")
    .trim();

  if (httpStatus === 429 || normalizedCode.includes("RATE_LIMIT") || /rate.?limit|too many/i.test(cleanMsg)) {
    return {
      title: "Too Many Requests",
      detail: cleanMsg || "You are making requests too quickly. Please wait a minute and try again.",
      tone: "amber",
    };
  }
  if (normalizedCode.includes("DISPOSABLE") || normalizedCode.includes("TEMP_EMAIL") || /disposable|temporary email|temp.?mail/i.test(cleanMsg)) {
    return {
      title: "Disposable Email Blocked",
      detail:
        cleanMsg ||
        "Temporary or disposable email addresses are not allowed on Free Hosting. Please use a permanent, verified email account.",
      tone: "rose",
    };
  }
  if (
    normalizedCode.includes("ALT") ||
    normalizedCode.includes("MULTI_ACCOUNT") ||
    normalizedCode.includes("IP_LIMIT") ||
    normalizedCode.includes("SUBNET") ||
    normalizedCode.includes("FINGERPRINT") ||
    normalizedCode.includes("VPN") ||
    normalizedCode.includes("PROXY") ||
    /alt[- ]?account|same ip|subnet|fingerprint|vpn|proxy|already.*free server/i.test(cleanMsg)
  ) {
    return {
      title: "Anti-Abuse & Alt-Account Check Triggered",
      detail:
        cleanMsg ||
        "Only 1 free server is allowed per person, device, and network. VPNs, proxies, and alt-accounts are blocked.",
      tone: "rose",
    };
  }
  if (
    normalizedCode.includes("BANNED") ||
    normalizedCode.includes("SUSPENDED") ||
    /banned|restricted|suspended/i.test(cleanMsg)
  ) {
    return {
      title: "Account Restricted",
      detail: cleanMsg || "Your account is currently restricted from Free Hosting. Appeal via Discord if you believe this is an error.",
      tone: "rose",
    };
  }
  if (
    httpStatus === 401 ||
    normalizedCode.includes("UNAUTH") ||
    normalizedCode.includes("EMAIL_NOT_VERIFIED") ||
    normalizedCode.includes("DISCORD") ||
    /sign in|verify.*email|discord/i.test(cleanMsg)
  ) {
    return {
      title: "Verification Required",
      detail: cleanMsg || "Complete email verification and Discord linking before deploying a free server.",
      tone: "amber",
    };
  }
  if (normalizedCode === "ALREADY_CLAIMED") {
    return {
      title: "Free Server Already Claimed",
      detail: cleanMsg || "You already have an active free server. Only 1 free server is allowed per account.",
      tone: "amber",
    };
  }
  if (normalizedCode === "INVALID_SERVER_NAME" || normalizedCode === "INVALID_SERVER_ID" || normalizedCode === "FORBIDDEN_OVERRIDE") {
    return {
      title: "Invalid Server Configuration",
      detail: cleanMsg || "Use only letters, numbers, spaces, hyphens, or underscores for your server name.",
      tone: "amber",
    };
  }
  if (normalizedCode === "FORBIDDEN_SERVER_OWNERSHIP") {
    return {
      title: "Access Denied",
      detail: cleanMsg || "You can only renew or manage your own free server.",
      tone: "rose",
    };
  }
  if (normalizedCode.includes("CONCURRENT") || normalizedCode.includes("IN_PROGRESS") || /in progress|already deploying/i.test(cleanMsg)) {
    return {
      title: "Deployment Already In Progress",
      detail: cleanMsg || "A server deployment is already running for your account. Please wait a moment.",
      tone: "amber",
    };
  }
  if (normalizedCode.includes("SLOTS_FULL") || /slots? full/i.test(cleanMsg)) {
    return {
      title: "Batch Slots Full",
      detail: cleanMsg || "All free slots for this plan are currently claimed. Join our Discord for the next batch drop.",
      tone: "amber",
    };
  }
  return {
    title: "Unable to Complete Request",
    detail: cleanMsg || "Could not deploy your free server right now. Please try again shortly.",
    tone: "rose",
  };
}

function FreeHostingPage() {
  const { resolvedTheme } = useDashboardTheme(true);
  const [status, setStatus] = useState<FreeStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedEggs, setSelectedEggs] = useState<Record<string, number>>({});
  const [serverNames, setServerNames] = useState<Record<string, string>>({});
  const [deployingPlan, setDeployingPlan] = useState<string | null>(null);
  const [renewing, setRenewing] = useState(false);
  const [credsOpen, setCredsOpen] = useState(false);
  const [credsLoading, setCredsLoading] = useState(false);
  const [credsData, setCredsData] = useState<FreeCredentialsState | null>(null);
  const [credsShowPass, setCredsShowPass] = useState(false);
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [actionAlert, setActionAlert] = useState<FreeHostingAlert | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/free-hosting/status", {
        credentials: "include",
        cache: "no-store",
      });
      if (res.status === 429) {
        const alert = classifyFreeHostingError(429, "RATE_LIMITED");
        setActionAlert(alert);
        toast.error(alert.detail);
        return;
      }
      const json = (await res.json()) as FreeStatusPayload;
      if (json.ok) {
        setStatus(json);
        setSelectedEggs((prev) => {
          const next = { ...prev };
          for (const plan of json.plans) {
            if (!next[plan.id] && plan.allowedEggs[0]) {
              next[plan.id] = plan.allowedEggs[0].eggId;
            }
          }
          return next;
        });
      }
    } catch {
      toast.error("Failed to load live free hosting slots.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("discord_linked") === "1") {
        toast.success(
          sp.get("discord_joined") === "1"
            ? "Discord linked & you joined our Discord server!"
            : "Discord account linked successfully!",
        );
      }
      if (sp.get("discord_warning")) {
        const warn = sp.get("discord_warning")!.slice(0, 220);
        toast.warning(warn);
        setActionAlert({ title: "Discord Verification Notice", detail: warn, tone: "amber" });
      }
      if (sp.get("discord_error")) {
        const err = sp.get("discord_error")!.slice(0, 220);
        const alert = classifyFreeHostingError(400, "DISCORD_ERROR", err);
        toast.error(alert.detail);
        setActionAlert(alert);
      }
      if (
        sp.has("discord_linked") ||
        sp.has("discord_joined") ||
        sp.has("discord_warning") ||
        sp.has("discord_error")
      ) {
        sp.delete("discord_linked");
        sp.delete("discord_joined");
        sp.delete("discord_warning");
        sp.delete("discord_error");
        const cleanQuery = sp.toString();
        window.history.replaceState(
          window.history.state,
          "",
          `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`,
        );
      }
    }
  }, [loadStatus]);

  const handleDeploy = async (plan: FreePlanView) => {
    if (!policyAccepted) {
      const alert: FreeHostingAlert = {
        title: "Acceptable Use Policy Required",
        detail: "Please acknowledge the Acceptable Use & Anti-Abuse Policy before deploying a free server.",
        tone: "amber",
      };
      setActionAlert(alert);
      toast.error(alert.detail);
      return;
    }
    const eggId = selectedEggs[plan.id] ?? plan.allowedEggs[0]?.eggId;
    if (!eggId) {
      toast.error(`No game eggs are currently configured for ${plan.name}.`);
      return;
    }
    const serverName = (serverNames[plan.id] || `${plan.name} Server`).trim();
    setDeployingPlan(plan.id);
    setActionAlert(null);
    try {
      const deviceFp = await computeDeviceFingerprint();
      const res = await fetch("/api/free-hosting/provision", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(deviceFp ? { "x-sparrowx-device-fp": deviceFp } : {}),
        },
        body: JSON.stringify({ planId: plan.id, eggId, serverName, ...(deviceFp ? { deviceFp } : {}) }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        code?: string;
        discordInviteUrl?: string;
      };
      if (!res.ok || !json.ok) {
        const alert = classifyFreeHostingError(res.status, json.code, json.error);
        setActionAlert(alert);
        toast.error(alert.detail);
        if (json.code === "SLOTS_FULL" || json.code === "PLAN_SLOTS_FULL") {
          await loadStatus();
        }
        return;
      }
      setActionAlert(null);
      toast.success(`${plan.name} server deployed! Loading your Free Panel login…`);
      await loadStatus();
      void handleCredentials("reveal", true);
    } catch {
      const alert: FreeHostingAlert = {
        title: "Network Error",
        detail: "Unable to reach the deployment service. Please check your connection and try again.",
        tone: "rose",
      };
      setActionAlert(alert);
      toast.error(alert.detail);
    } finally {
      setDeployingPlan(null);
    }
  };

  const handleCredentials = async (action: "reveal" | "reset", silentOpen = false) => {
    setCredsLoading(true);
    try {
      const res = await fetch("/api/free-hosting/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        panelUrl?: string;
        email?: string;
        username?: string;
        password?: string;
        resetApplied?: boolean;
        error?: string;
        code?: string;
      };
      if (!res.ok || !json.ok || !json.password || !json.email || !json.username) {
        if (!silentOpen) {
          const alert = classifyFreeHostingError(res.status, json.code, json.error);
          setActionAlert(alert);
          toast.error(alert.detail);
        }
        return;
      }
      setCredsData({
        panelUrl: json.panelUrl || status?.panelUrl || "https://free.game.sparrowx.net",
        email: json.email,
        username: json.username,
        password: json.password,
      });
      setCredsOpen(true);
      if (action === "reset") {
        setCredsShowPass(true);
        toast.success("Free Panel password reset! Use the updated password below to sign in.");
      }
    } catch {
      if (!silentOpen) {
        toast.error("Unable to fetch Free Panel credentials right now.");
      }
    } finally {
      setCredsLoading(false);
    }
  };

  const copyCredField = (label: string, value: string) => {
    void navigator.clipboard.writeText(value).then(
      () => toast.success(`${label} copied to clipboard`),
      () => toast.error(`Could not copy ${label}`),
    );
  };

  const handleRenew = async (server: ExistingServerView) => {
    setRenewing(true);
    setActionAlert(null);
    try {
      const idOrSub = server.pteroServerId ?? server.subscriptionId;
      const res = await fetch(`/api/free-hosting/renew/${encodeURIComponent(String(idOrSub))}`, {
        method: "POST",
        credentials: "include",
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string };
      if (!res.ok || !json.ok) {
        const alert = classifyFreeHostingError(res.status, json.code, json.error);
        setActionAlert(alert);
        toast.error(alert.detail);
        return;
      }
      toast.success(`Renewed for another ${status?.renewalDays ?? 5} days!`);
      await loadStatus();
    } catch {
      const alert: FreeHostingAlert = {
        title: "Renewal Failed",
        detail: "Network error while renewing your server. Please try again.",
        tone: "rose",
      };
      setActionAlert(alert);
      toast.error(alert.detail);
    } finally {
      setRenewing(false);
    }
  };

  const handleWake = async (server: ExistingServerView) => {
    setRenewing(true);
    setActionAlert(null);
    try {
      const idOrSub = server.pteroServerId ?? server.subscriptionId;
      const res = await fetch(`/api/free-hosting/renew/${encodeURIComponent(String(idOrSub))}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "wake" }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string };
      if (!res.ok || !json.ok) {
        const alert = classifyFreeHostingError(res.status, json.code, json.error);
        setActionAlert(alert);
        toast.error(alert.detail);
        return;
      }
      toast.success("Server woken up and starting!");
      await loadStatus();
    } catch {
      const alert: FreeHostingAlert = {
        title: "Wake Failed",
        detail: "Network error while waking your server. Please try again.",
        tone: "rose",
      };
      setActionAlert(alert);
      toast.error(alert.detail);
    } finally {
      setRenewing(false);
    }
  };

  const u = status?.user ?? null;
  const emailOk = !u?.requireVerifiedEmail || Boolean(u?.emailVerified);
  const discordOk = !u?.requireDiscordOauth || Boolean(u?.discordLinked);
  const guildOk = !u?.requireDiscordGuild || Boolean(u?.inDiscordGuild);
  const isEligible = Boolean(u && !u.isBanned && emailOk && discordOk && guildOk);

  if (isServiceTemporarilyDisabled("game")) {
    return <ServiceDisabledNotice service="game" />;
  }

  return (
    <div
      data-dash-theme={resolvedTheme}
      className="spx-dash-root min-h-dvh overflow-x-clip bg-[#000000] text-zinc-100 pb-safe"
    >
      <FreeServiceAdSense />
      <Toaster theme="dark" position="bottom-right" />

      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#000000]/95 backdrop-blur-xl pt-safe">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 sm:gap-4 px-3.5 sm:px-5 py-3">
          <Link to="/" className="flex items-center gap-2 sm:gap-2.5 min-w-0 shrink-0">
            <img
              src="/logos/sparrowx-silver.png"
              alt="SparrowX Technologies Logo"
              width={28}
              height={28}
              className="size-7 object-contain shrink-0"
            />
            <span className="font-display text-xs sm:text-sm font-bold tracking-[0.14em] sm:tracking-[0.16em] text-white">
              SPARROWX
            </span>
            <span className="hidden sm:inline-block rounded-md border border-white/[0.1] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-300">
              Free Hosting
            </span>
          </Link>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <DashboardThemeToggle compact />
            {u ? (
              <span className="hidden rounded-lg border border-white/[0.08] bg-[#050505] px-2.5 py-1.5 font-mono text-[11px] text-zinc-300 md:inline-block max-w-[180px] truncate">
                {u.email}
              </span>
            ) : (
              <a
                href={buildMasterHref(`/login?next=${encodeURIComponent(typeof window !== "undefined" && window.location.hostname.startsWith("free.") ? "https://free.sparrowx.net/" : "/free-hosting")}`)}
                className="inline-flex min-h-[38px] items-center rounded-lg bg-white px-3 sm:px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-zinc-200"
              >
                Sign In
              </a>
            )}
            <a
              href="https://game.sparrowx.net"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400/60 bg-gradient-to-r from-amber-500/20 via-yellow-500/15 to-amber-500/20 px-3 sm:px-3.5 py-1.5 text-xs font-semibold text-amber-200 shadow-[0_0_20px_rgba(245,158,11,0.45)] transition-all hover:border-amber-300 hover:text-white hover:shadow-[0_0_28px_rgba(245,158,11,0.75)] whitespace-nowrap"
            >
              <span>Wanna be Pro ??</span>
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 sm:px-5 py-6 sm:py-10">
        {/* Action Error / Anti-Abuse / Rate-Limit Alert Banner */}
        {actionAlert && (
          <div
            role="alert"
            className={`flex items-start justify-between gap-3 rounded-2xl border p-4 ${
              actionAlert.tone === "rose"
                ? "border-rose-500/40 bg-[#0A0505] text-rose-100"
                : "border-amber-500/40 bg-[#0A0805] text-amber-100"
            }`}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle
                className={`mt-0.5 size-4 shrink-0 ${
                  actionAlert.tone === "rose" ? "text-rose-400" : "text-amber-400"
                }`}
              />
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-white">{actionAlert.title}</p>
                <p className="text-xs text-zinc-300 leading-relaxed">{actionAlert.detail}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActionAlert(null)}
              aria-label="Dismiss alert"
              className="rounded-md p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* Prominent Ban Notice + Discord Appeal CTA */}
        {u?.isBanned && (
          <section className="rounded-2xl border border-rose-500/45 bg-[#0A0505] p-6 space-y-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1.5">
                <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-400">
                  <ShieldAlert className="size-3.5" /> Account Banned / Restricted
                </p>
                <h2 className="font-display text-xl font-bold text-white">
                  Your Account Has Been Banned / Restricted
                </h2>
                <p className="text-sm text-zinc-300">
                  Reason: <strong className="text-white">{u.banReason || "Policy or anti-abuse violation"}</strong>
                </p>
                <p className="font-mono text-[11px] text-zinc-400">
                  Account: {u.email}
                  {u.bannedAt ? ` · Banned on ${new Date(u.bannedAt).toLocaleString("en-IN")}` : ""}
                </p>
              </div>
              <a
                href={status?.discordInviteUrl || "https://discord.gg/JutnArETVD"}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white hover:bg-rose-400"
              >
                <Users className="size-4" /> Appeal Ban on Discord <ExternalLink className="size-3.5" />
              </a>
            </div>
          </section>
        )}

        {/* Hero + Live Batch Counter */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#050505] p-6 sm:p-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-3 max-w-2xl">
              <p className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-400">
                <Gamepad2 className="size-3.5 text-sky-400" aria-hidden="true" />
                <span>{status?.batchLabel ?? "Batch #1"} · Discord Bot &amp; Minecraft Only</span>
              </p>
              <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Free Discord Bot &amp; Minecraft Hosting
              </h1>
              <p className="text-sm leading-relaxed text-zinc-400">
                Free DDoS-shielded Discord bot (Node.js / Python) &amp; Minecraft hosting. One per user · {status?.loginInactivityHours ?? 12}h dashboard login check-in ·{" "}
                {status?.inactivityDeleteDays ?? 3}d inactive delete · {status?.idleSleepMinutes ?? 20}m empty hibernate.
              </p>
            </div>

            <div className="w-full lg:max-w-xs rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-5 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-400 font-medium">Live Slot Availability</span>
                <button
                  type="button"
                  onClick={() => void loadStatus()}
                  className="text-zinc-400 hover:text-white"
                  aria-label="Refresh slot count"
                >
                  <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
                </button>
              </div>
              <div className="flex items-baseline gap-2 tabular-nums">
                <span className="font-display text-3xl font-bold text-white">
                  {status ? status.availableSlots : "—"}
                </span>
                <span className="text-sm text-zinc-400">/ {status?.globalCap ?? 60} slots left</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full transition-all ${
                    status?.slotsFull ? "bg-rose-500" : "bg-emerald-400"
                  }`}
                  style={{
                    width: status
                      ? `${Math.min(100, Math.round((status.usedSlots / Math.max(1, status.globalCap)) * 100))}%`
                      : "0%",
                  }}
                />
              </div>
              {status?.slotsFull ? (
                <a
                  href={status.discordInviteUrl || "https://discord.gg/JutnArETVD"}
                  target="_blank"
                  rel="noreferrer"
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200"
                >
                  <Users className="size-3.5" /> Join Waitlist on Discord
                </a>
              ) : (
                <p className="font-mono text-[10px] text-zinc-400">
                  {status?.nodeCount ?? 0} active game server node{(status?.nodeCount ?? 0) === 1 ? "" : "s"} · MOTD:{" "}
                  {status?.motdBranding ?? "Powered by SparrowX.net"}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Existing Free Server Card & 5-Day Renewal Loop */}
        {u?.existingFreeServer && (
          <section className="rounded-2xl border border-white/[0.12] bg-[#050505] p-6 space-y-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                      u.existingFreeServer.status !== "active"
                        ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                        : u.existingFreeServer.hibernatedAt
                          ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                          : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    }`}
                  >
                    {u.existingFreeServer.status !== "active"
                      ? "Suspended — Grace Period"
                      : u.existingFreeServer.hibernatedAt
                        ? "Hibernated"
                        : "Active Free Server"}
                  </span>
                  {u.existingFreeServer.pteroServerId && (
                    <span className="font-mono text-[11px] text-zinc-400">
                      Panel #{u.existingFreeServer.pteroServerId}
                    </span>
                  )}
                </div>
                <h2 className="font-display text-xl font-bold text-white">
                  {u.existingFreeServer.planName}
                </h2>
                <p className="flex items-center gap-1.5 text-xs text-zinc-300">
                  <Clock className="size-3.5 text-zinc-400" />
                  <span className="tabular-nums">{formatCountdown(u.existingFreeServer.expiresAt)}</span>
                  {u.existingFreeServer.suspendedReason && (
                    <span className="text-amber-300">· {u.existingFreeServer.suspendedReason}</span>
                  )}
                  {u.existingFreeServer.hibernatedAt && u.existingFreeServer.hibernateReason && (
                    <span className="text-sky-300">· {u.existingFreeServer.hibernateReason}</span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {u.existingFreeServer.hibernatedAt && u.existingFreeServer.status === "active" && (
                  <Button
                    type="button"
                    disabled={renewing}
                    onClick={() => void handleWake(u.existingFreeServer!)}
                    className="rounded-xl bg-sky-400 text-black font-semibold hover:bg-sky-300"
                  >
                    {renewing ? <Loader2 className="size-4 animate-spin" /> : <Zap className="size-4" />}
                    Wake Server
                  </Button>
                )}
                <Button
                  type="button"
                  disabled={renewing}
                  onClick={() => void handleRenew(u.existingFreeServer!)}
                  className="rounded-xl bg-white text-black font-semibold hover:bg-zinc-200"
                >
                  {renewing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                  Renew Free ({status?.renewalDays ?? 5} Days)
                </Button>
                <a
                  href={status?.panelUrl || "https://free.game.sparrowx.net"}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#0A0A0A] px-4 py-2 text-xs font-semibold text-white hover:border-white/25"
                >
                  Open Free Panel <ExternalLink className="size-3.5" />
                </a>
                <Button
                  type="button"
                  disabled={credsLoading}
                  onClick={() => {
                    if (credsOpen && credsData) {
                      setCredsOpen(false);
                    } else {
                      void handleCredentials("reveal");
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#0A0A0A] px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/[0.06] hover:border-white/25"
                >
                  {credsLoading ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="size-3.5 text-sky-400" />
                  )}
                  {credsOpen ? "Hide Panel Login" : "Panel Login Details"}
                </Button>
              </div>
            </div>

            {credsOpen && credsData && (
              <div className="rounded-xl border border-sky-500/25 bg-[#0A0A0A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-white">Free Game Panel Credentials</p>
                    <p className="text-[11px] text-zinc-400">
                      Sign in at{" "}
                      <a
                        href={credsData.panelUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-sky-400 underline hover:text-sky-300"
                      >
                        {credsData.panelUrl}
                      </a>{" "}
                      using your email or username and password below.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={credsLoading}
                    onClick={() => void handleCredentials("reset")}
                    className="rounded-lg border border-white/15 bg-white/[0.05] text-[11px] font-semibold text-zinc-200 hover:bg-white/10"
                  >
                    {credsLoading ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                    Reset Panel Password
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-3 text-xs">
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#050505] px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">Email</p>
                      <p className="truncate font-mono text-zinc-200">{credsData.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyCredField("Email", credsData.email)}
                      className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                      aria-label="Copy panel email"
                    >
                      <Copy className="size-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#050505] px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">Username</p>
                      <p className="truncate font-mono text-zinc-200">{credsData.username}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyCredField("Username", credsData.username)}
                      className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                      aria-label="Copy panel username"
                    >
                      <Copy className="size-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#050505] px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">Password</p>
                      <p className="truncate font-mono text-zinc-200">
                        {credsShowPass ? credsData.password : "••••••••••••••••"}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setCredsShowPass((v) => !v)}
                        className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                        aria-label={credsShowPass ? "Hide password" : "Show password"}
                      >
                        {credsShowPass ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyCredField("Password", credsData.password)}
                        className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                        aria-label="Copy panel password"
                      >
                        <Copy className="size-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5 text-xs text-zinc-300">
                <Zap className="mt-0.5 size-4 shrink-0 text-sky-400" aria-hidden="true" />
                <span>
                  {status?.upgradeBannerText ??
                    "Want Modpacks, Backups, Zero-Lag NVMe & Mumbai (in-mum) nodes? Upgrade with Sparrow Coins or 50% OFF."}
                </span>
              </div>
              <div className="flex shrink-0 gap-2">
                <Link
                  to="/game/dashboard"
                  search={{}}
                  className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-zinc-200"
                >
                  Upgrade Now (50% OFF)
                </Link>
              </div>
            </div>
          </section>
        )}

        {/* Verification Gate Checklist */}
        {!u?.existingFreeServer && (
          <section className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">Unlock Checklist (Anti-Abuse Gate)</h2>
              {u?.isBanned && (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-rose-400">
                  <ShieldAlert className="size-3.5" />
                  Account restricted{u.banReason ? `: ${u.banReason}` : ""}
                </span>
              )}
            </div>

            {!u ? (
              <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-white">
                      Sign in with Google, GitHub, or SparrowX &amp; Link Discord
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      Protected by SparrowX anti-alt verification (device fingerprint, IP/subnet check &amp; 1 free server per person).
                    </p>
                  </div>
                  <a
                    href={buildMasterHref(`/login?next=${encodeURIComponent(typeof window !== "undefined" && window.location.hostname.startsWith("free.") ? "https://free.sparrowx.net/" : "/free-hosting")}`)}
                    className="rounded-xl border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/[0.1]"
                  >
                    Email Sign In
                  </a>
                </div>
                <OAuthSignInButtons
                  nextPath={
                    typeof window !== "undefined" && window.location.hostname.startsWith("free.")
                      ? "https://free.sparrowx.net/"
                      : "/free-hosting"
                  }
                  layout="row"
                  compact
                />
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-3">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5 min-w-0">
                  <div className="flex items-center gap-2.5 text-xs min-w-0">
                    <Mail className={`size-4 shrink-0 ${emailOk ? "text-emerald-400" : "text-amber-400"}`} />
                    <div className="min-w-0">
                      <p className="font-semibold text-white">Verified Email</p>
                      <p className="text-[11px] text-zinc-400 truncate">{u.email}</p>
                    </div>
                  </div>
                  {emailOk ? (
                    <CheckCircle2 className="size-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Link
                      to="/game/dashboard"
                      search={{}}
                      className="rounded-md bg-amber-500/20 px-2.5 py-1 text-[10px] font-semibold text-amber-200"
                    >
                      Verify
                    </Link>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
                  <div className="flex items-center gap-2.5 text-xs">
                    <Users className={`size-4 ${discordOk ? "text-emerald-400" : "text-sky-400"}`} />
                    <div>
                      <p className="font-semibold text-white">Discord Linked</p>
                      <p className="text-[11px] text-zinc-400">
                        {u.discordLinked ? u.discordUsername || "Connected" : "Required (1 per user)"}
                      </p>
                    </div>
                  </div>
                  {discordOk ? (
                    <CheckCircle2 className="size-4 text-emerald-400 shrink-0" />
                  ) : (
                    <a
                      href={buildDiscordLoginHref(
                        typeof window !== "undefined" && window.location.hostname.startsWith("free.")
                          ? "https://free.sparrowx.net/"
                          : "/free-hosting",
                      )}
                      className="rounded-md bg-white px-2.5 py-1 text-[10px] font-semibold text-black hover:bg-zinc-200"
                    >
                      Link
                    </a>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
                  <div className="flex items-center gap-2.5 text-xs">
                    <ShieldAlert className={`size-4 ${guildOk ? "text-emerald-400" : "text-amber-400"}`} />
                    <div>
                      <p className="font-semibold text-white">Discord Server</p>
                      <p className="text-[11px] text-zinc-400">
                        {guildOk ? "Member verified" : "Join to stay active"}
                      </p>
                    </div>
                  </div>
                  {guildOk ? (
                    <CheckCircle2 className="size-4 text-emerald-400 shrink-0" />
                  ) : (
                    <a
                      href={status?.discordInviteUrl || "https://discord.gg/JutnArETVD"}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-md bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-white/20"
                    >
                      Join
                    </a>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Concise Acceptable Use & Anti-Abuse Policy + Deployment Acknowledgement */}
        <section
          aria-label="Acceptable Use and Anti-Abuse Policy"
          className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-white">Acceptable Use &amp; Anti-Abuse Policy</h2>
            </div>
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">
              Automated Suspension Enforced
            </span>
          </div>

          <ul className="grid gap-2 text-xs text-zinc-400 sm:grid-cols-2 lg:grid-cols-5">
            <li className="rounded-xl border border-white/[0.06] bg-[#0A0A0A] px-3 py-2">
              <span className="font-semibold text-zinc-200">1 Server / Person</span> — Strictly 1 free server per person, device, and network.
            </li>
            <li className="rounded-xl border border-white/[0.06] bg-[#0A0A0A] px-3 py-2">
              <span className="font-semibold text-zinc-200">No Crypto-Mining</span> — Miners, stratum pools, and CPU pegging are auto-purged.
            </li>
            <li className="rounded-xl border border-white/[0.06] bg-[#0A0A0A] px-3 py-2">
              <span className="font-semibold text-zinc-200">No DDoS / Flooding</span> — Attack scripts, booters, and port scanners are banned.
            </li>
            <li className="rounded-xl border border-white/[0.06] bg-[#0A0A0A] px-3 py-2">
              <span className="font-semibold text-zinc-200">No Proxy / Tunnels</span> — No VPN relays, ngrok/frp tunnels, or reverse shells.
            </li>
            <li className="rounded-xl border border-white/[0.06] bg-[#0A0A0A] px-3 py-2">
              <span className="font-semibold text-zinc-200">No Alt-Accounts</span> — Temp emails and multi-account farming trigger permanent bans.
            </li>
          </ul>

          {!u?.existingFreeServer && (
            <label className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={policyAccepted}
                onChange={(e) => {
                  setPolicyAccepted(e.target.checked);
                  if (e.target.checked && actionAlert?.title === "Acceptable Use Policy Required") {
                    setActionAlert(null);
                  }
                }}
                className="mt-0.5 size-4 rounded border-white/20 bg-black accent-white"
              />
              <span>
                I acknowledge and agree to the <strong className="text-white">SparrowX Acceptable Use &amp; Anti-Abuse Policy</strong>{" "}
                (1 free server per person/network; automated suspension and ban enforced for crypto-mining, DDoS, proxy/tunnel abuse, or alt-accounts).
              </span>
            </label>
          )}
        </section>

        {/* 2 Focused Free Plans — Discord Bot & Minecraft Only */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xl font-bold text-white">Approved Free Plans — Discord Bot &amp; Minecraft Only</h2>
            <span className="font-mono text-[11px] text-zinc-500">
              Discord Bots &amp; Minecraft (Paper / Vanilla) only · Modpacks &amp; other games blocked
            </span>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            All free servers deploy under strict resource caps (up to 2 GB RAM, 100% CPU, 5 GB disk, 0 MB swap, OOM protection) and continuous automated abuse monitoring.
          </p>

          {loading && !status ? (
            <div
              role="status"
              aria-live="polite"
              aria-label="Loading live free slots…"
              className="grid gap-5 md:grid-cols-2"
            >
              <span className="sr-only">Loading live free slots…</span>
              {[0, 1].map((n) => (
                <div
                  key={n}
                  className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#050505] p-6 space-y-5 min-h-[340px]"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-2 flex-1">
                        <Skeleton className="h-5 w-36" />
                        <Skeleton className="h-3 w-28" />
                      </div>
                      <Skeleton className="h-5 w-14 rounded-md" />
                    </div>
                    <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[#0A0A0A] p-3.5">
                      <Skeleton className="h-8 w-full" />
                      <Skeleton className="h-8 w-full" />
                      <Skeleton className="h-8 w-full" />
                      <Skeleton className="h-8 w-full" />
                    </div>
                    <Skeleton className="h-10 w-full rounded-lg" />
                  </div>
                  <Skeleton className="h-11 w-full rounded-xl" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              {(status?.plans ?? []).map((plan) => {
                const selectedEggId = selectedEggs[plan.id];
                const hasEggs = plan.allowedEggs.length > 0;
                const canDeploy =
                  isEligible &&
                  policyAccepted &&
                  !u?.existingFreeServer &&
                  !plan.slotsFull &&
                  hasEggs &&
                  (status?.nodeCount ?? 0) > 0;

                return (
                  <article
                    key={plan.id}
                    className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#050505] p-6 space-y-5"
                  >
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="font-display text-lg font-bold text-white">{plan.name}</h3>
                          <p className="font-mono text-[11px] text-zinc-400">₹0 / free · Renew every {status?.renewalDays ?? 5}d</p>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                            plan.slotsFull
                              ? "border border-rose-500/35 bg-rose-500/10 text-rose-300"
                              : "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          }`}
                        >
                          {plan.availableSlots} / {plan.slotCap}
                        </span>
                      </div>

                      <dl className="grid grid-cols-2 gap-2 rounded-xl border border-white/[0.07] bg-[#0A0A0A] p-3.5 text-xs">
                        <div>
                          <dt className="text-zinc-500">RAM</dt>
                          <dd className="font-mono font-semibold text-white">{plan.ramMb} MB</dd>
                        </div>
                        <div>
                          <dt className="text-zinc-500">CPU Limit</dt>
                          <dd className="font-mono font-semibold text-white">{plan.cpuPercent}%</dd>
                        </div>
                        <div>
                          <dt className="text-zinc-500">Disk</dt>
                          <dd className="font-mono font-semibold text-white">{formatDiskGb(plan.diskMb)}</dd>
                        </div>
                        <div>
                          <dt className="text-zinc-500">DB / Backups</dt>
                          <dd className="font-mono font-semibold text-white">
                            {plan.databasesLimit} DB / {plan.backupsLimit} BK
                          </dd>
                        </div>
                      </dl>

                      <div className="space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                          Allowed Runtimes / Eggs
                        </p>
                        {!hasEggs ? (
                          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 flex items-center gap-2">
                            <XCircle className="size-3.5 shrink-0" />
                            <span>
                              {plan.id === "free-discord-bot"
                                ? "Discord Bot eggs (Node.js / Python) are being linked in the panel. Check back soon."
                                : "Admin is linking eggs for this plan. Check back soon."}
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {plan.allowedEggs.map((egg) => {
                              const active = selectedEggId === egg.eggId;
                              return (
                                <button
                                  key={egg.eggId}
                                  type="button"
                                  onClick={() =>
                                    setSelectedEggs((prev) => ({ ...prev, [plan.id]: egg.eggId }))
                                  }
                                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                                    active
                                      ? "border-white/40 bg-white text-black font-semibold"
                                      : "border-white/[0.08] bg-[#0A0A0A] text-zinc-300 hover:border-white/25"
                                  }`}
                                >
                                  {egg.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {hasEggs && !u?.existingFreeServer && (
                        <div className="space-y-1.5">
                          <label
                            htmlFor={`free-name-${plan.id}`}
                            className="text-[11px] font-medium text-zinc-400"
                          >
                            Server Name
                          </label>
                          <Input
                            id={`free-name-${plan.id}`}
                            value={serverNames[plan.id] ?? ""}
                            onChange={(e) =>
                              setServerNames((prev) => ({ ...prev, [plan.id]: e.target.value }))
                            }
                            placeholder={
                              plan.id === "free-discord-bot"
                                ? "My Discord Bot"
                                : "My Minecraft Server"
                            }
                            maxLength={48}
                            className="border-white/[0.08] bg-[#0A0A0A] text-xs text-white"
                          />
                        </div>
                      )}
                    </div>

                    <div className="space-y-3 pt-2">
                      {plan.slotsFull ? (
                        <a
                          href={status?.discordInviteUrl || "https://discord.gg/JutnArETVD"}
                          target="_blank"
                          rel="noreferrer"
                          className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#0A0A0A] px-4 py-2.5 text-xs font-semibold text-zinc-200 hover:border-white/25"
                        >
                          <Lock className="size-3.5" /> Slots Full — Join Waitlist
                        </a>
                      ) : !u ? (
                        <a
                          href={`/login?next=${encodeURIComponent("/free-hosting")}`}
                          className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-semibold text-black hover:bg-zinc-200"
                        >
                          <Rocket className="size-4" /> Sign In to Deploy
                        </a>
                      ) : (
                        <Button
                          type="button"
                          disabled={!canDeploy || deployingPlan !== null}
                          onClick={() => void handleDeploy(plan)}
                          className="w-full rounded-xl bg-white font-semibold text-black hover:bg-zinc-200 disabled:bg-white/10 disabled:text-zinc-500"
                        >
                          {deployingPlan === plan.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Rocket className="size-4" />
                          )}
                          {u.existingFreeServer
                            ? "Already Claimed (1/User)"
                            : !isEligible
                              ? "Complete Checklist Above"
                              : !policyAccepted
                                ? "Accept Policy Above to Deploy"
                                : `Deploy ${plan.name}`}
                        </Button>
                      )}

                      <p className="text-[11px] leading-snug text-zinc-400">
                        Need Modpacks, Backups, NVMe &amp; Mumbai (in-mum) nodes?{" "}
                        <Link to="/game/dashboard" search={{}} className="text-zinc-200 underline underline-offset-2 hover:text-white">
                          Upgrade with Sparrow Coins or 50% OFF
                        </Link>
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* SSR Editorial & Fair-Use Guide */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#050505] p-6 sm:p-8 space-y-6">
          <div className="space-y-2 max-w-3xl">
            <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
              How Free Hosting Works
            </p>
            <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Community Discord Bot &amp; Minecraft Hosting &amp; Fair-Use Policy
            </h2>
            <p className="text-sm text-zinc-300 leading-relaxed">
              SparrowX Free Hosting (Batch #1) provides container-isolated Discord bot and Minecraft
              server slots for developers, communities, and friends without requiring a credit card.
              Free slots are sustained by community upgrades and clearly labeled Google AdSense
              placements on public pages — as detailed in our{" "}
              <a href={buildMasterHref("/privacy")} className="text-white underline underline-offset-4">
                Privacy Policy
              </a>
              .
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs sm:text-sm">
            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-5 space-y-2">
              <h3 className="font-semibold text-white">Discord Bots &amp; Minecraft Only</h3>
              <p className="text-zinc-400 leading-relaxed">
                Host Node.js or Python Discord bots and Paper or Vanilla Minecraft servers with live web
                console access, SFTP file management, startup variable controls, and automated crash
                diagnostics.
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-5 space-y-2">
              <h3 className="font-semibold text-white">Activity Auto-Sleep &amp; 1-Click Wake</h3>
              <p className="text-zinc-400 leading-relaxed">
                To keep Batch #1 slots fast for active players, idle servers automatically stop after 12
                hours without panel login or active players. Your files remain preserved so you can wake
                your server anytime with a single click from your dashboard.
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-5 space-y-2">
              <h3 className="font-semibold text-white">Anti-Abuse &amp; One-Server Limit</h3>
              <p className="text-zinc-400 leading-relaxed">
                Each verified user is limited to one active free server to prevent alt-account abuse.
                Crypto mining, outbound DDoS/scanning, and phishing workloads trigger immediate suspension
                under our{" "}
                <a href={buildMasterHref("/terms")} className="text-zinc-200 underline underline-offset-4">
                  Terms of Service
                </a>
                .
              </p>
            </div>
          </div>

          <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-400">
            <span className="font-mono uppercase tracking-wider text-zinc-500">Helpful Guides:</span>
            <a
              href={buildMasterHref("/guides/papermc-minecraft-server-optimization-guide")}
              className="text-zinc-200 hover:text-white underline underline-offset-4"
            >
              PaperMC 20 TPS Optimization Guide
            </a>
            <a
              href={buildMasterHref("/guides/discord-bot-24-7-nodejs-pm2-docker-guide")}
              className="text-zinc-200 hover:text-white underline underline-offset-4"
            >
              24/7 Discord Bot Hosting Guide
            </a>
            <a
              href={buildMasterHref("/guides")}
              className="text-zinc-200 hover:text-white underline underline-offset-4"
            >
              All Engineering Guides
            </a>
          </div>
        </section>
      </main>
      <AdminQuickClientInspector autoDetectAdmin />
      <SparrowxFooter service="game" />
    </div>
  );
}
