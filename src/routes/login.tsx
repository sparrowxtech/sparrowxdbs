import React, { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, Eye, EyeOff, Lock, LogOut, Mail, User } from "lucide-react";
import {
  buildGithubLoginHref,
  buildGoogleLoginHref,
  GitHubBrandIcon,
  GoogleBrandIcon,
} from "@/components/GoogleSignInButton";
import { SparrowxLoginLayout } from "@/components/auth/SparrowxLoginLayout";
import { useSystemConfigStatus } from "@/components/ui/NotConfiguredNotice";
import { resolveLoginServiceProfile } from "@/lib/login-service-profiles";
import { clearSessionToken, issueSignedSessionToken } from "@/lib/advanced-features";
import { deriveFiveDigitUid, formatUserUid, normalizeFiveDigitUid } from "@/lib/user-uid";
import {
  checkMasterSsoStatus,
  clearMasterSsoSession,
  type HydratedMasterSsoUser,
} from "@/lib/developer-connection";

import { buildNoIndexHead } from "@/lib/seo-profiles";
import { sanitizePublicUiError } from "@/lib/sanitize-public-error";
import { useDashboardTheme } from "@/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const Route = createFileRoute("/login")({
  head: () =>
    buildNoIndexHead(
      "Sign In — SparrowX",
      "Sign in once with SparrowX Unified SSO across Cloud Infra, Game Hosting, Cloud DB, Deploy PaaS, and API Gateway.",
    ),
  component: SparrowxLoginPage,
});

export function isNetsecLoginFlow(
  rawService: string | null | undefined,
  rawNext: string | null | undefined,
  hostname?: string | null,
): boolean {
  const svc = (rawService || "").trim().toLowerCase();
  if (svc === "netsec") return true;
  const host = (hostname || "").trim().toLowerCase();
  if (host === "netsec.sparrowx.net" || host.startsWith("netsec.")) return true;
  const next = (rawNext || "").trim();
  if (!next) return false;
  if (/^https?:\/\/netsec\.sparrowx\.net(?:\/|\?|#|$)/i.test(next)) return true;
  try {
    const parsed = new URL(next, "https://sparrowx.net");
    if (parsed.hostname.toLowerCase() === "netsec.sparrowx.net") return true;
  } catch {
    return false;
  }
  return false;
}

export function sanitizeNextPath(raw: string | null): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (trimmed.includes("\\") || /[\x00-\x1f\x7f]/.test(trimmed)) {
    return "/";
  }
  if (/^https:\/\/netsec\.sparrowx\.net(?:\/|\?|#|$)/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" && parsed.hostname.toLowerCase() === "netsec.sparrowx.net") {
        return parsed.toString();
      }
    } catch {
      return "/";
    }
  }
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/";
  }
  try {
    const parsed = new URL(trimmed, "https://sparrowx.net");
    if (parsed.origin !== "https://sparrowx.net") return "/";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

export function SparrowxLoginPage({
  initialNextPath,
  initialHost,
  initialService,
}: {
  initialNextPath?: string;
  initialHost?: string;
  initialService?: string;
} = {}) {
  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberDevice, setRememberDevice] = useState(true);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeUser, setActiveUser] = useState<HydratedMasterSsoUser | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const { status: configStatus } = useSystemConfigStatus();
  const { resolvedTheme } = useDashboardTheme(true);

  const { nextPath, authError, hostname, isNetsecAdminFlow } = useMemo(() => {
    if (initialNextPath !== undefined || initialService !== undefined) {
      return {
        nextPath: sanitizeNextPath(initialNextPath ?? null),
        authError: "",
        hostname: initialHost || "",
        isNetsecAdminFlow: isNetsecLoginFlow(initialService, initialNextPath, initialHost),
      };
    }
    if (typeof window === "undefined") {
      return {
        nextPath: "/",
        authError: "",
        hostname: initialHost || "",
        isNetsecAdminFlow: isNetsecLoginFlow(undefined, undefined, initialHost),
      };
    }
    const sp = new URLSearchParams(window.location.search);
    const rawNext = sp.get("next");
    const rawService = sp.get("service");
    const currentHost = window.location.hostname || "";
    return {
      nextPath: sanitizeNextPath(rawNext),
      authError: sp.get("auth_error") || "",
      hostname: currentHost,
      isNetsecAdminFlow: isNetsecLoginFlow(rawService, rawNext, currentHost),
    };
  }, [initialNextPath, initialHost, initialService]);

  const effectiveMode: "signin" | "register" = isNetsecAdminFlow ? "signin" : mode;

  const profile = useMemo(
    () => resolveLoginServiceProfile(nextPath, hostname),
    [nextPath, hostname],
  );

  const githubUrl = buildGithubLoginHref(nextPath);
  const googleUrl = buildGoogleLoginHref(nextPath);
  const githubCfg = configStatus?.integrations.githubOAuth;
  const googleCfg = configStatus?.integrations.googleOAuth;
  const githubNotConfigured = githubCfg !== undefined && !githubCfg.configured;
  const googleNotConfigured = googleCfg !== undefined && !googleCfg.configured;

  useEffect(() => {
    let active = true;
    void checkMasterSsoStatus().then((status) => {
      if (!active) return;
      if (status.status === "authenticated") {
        setActiveUser(status.user);
      } else if (status.status === "unauthenticated") {
        clearSessionToken();
        setActiveUser(null);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSignOutExisting = async () => {
    setSigningOut(true);
    clearSessionToken();
    await clearMasterSsoSession();
    setActiveUser(null);
    setSigningOut(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!email.trim() || !password) {
      setError("Enter both your email and password.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/master-sso", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email: email.trim(),
          password,
          mode: effectiveMode,
          ...(effectiveMode === "register" && fullName.trim() ? { fullName: fullName.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        user?: HydratedMasterSsoUser;
      };
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Invalid email or password.");
      }
      clearSessionToken();
      if (data.user?.email) {
        issueSignedSessionToken({
          id: data.user.id,
          email: data.user.email,
          fullName: data.user.fullName,
          role: data.user.role,
          tenantId: data.user.tenantId,
        });
      }
      window.location.replace(nextPath);
    } catch (err) {
      setError(sanitizePublicUiError(err, "Unable to sign in. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div data-dash-theme={resolvedTheme} className="spx-dash-root">
    <SparrowxLoginLayout profile={profile} backAction={
      <div className="flex items-center gap-2">
        <DashboardThemeToggle compact />
        <a
          href={profile.homeHref}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-zinc-200 hover:text-white transition-colors max-w-[160px] sm:max-w-none"
        >
          <span className="truncate">Back to {profile.shortLabel}</span>
        </a>
      </div>
    }>
      <div className="relative rounded-2xl border border-white/[0.12] bg-[#090B11]/92 backdrop-blur-xl p-4 sm:p-8 space-y-5 sm:space-y-6 shadow-[0_28px_80px_rgba(0,0,0,0.85)] min-w-0">
        {/* Top Ambient Hairline Accent */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-px left-8 right-8 h-px bg-gradient-to-r from-transparent via-[#FDE68A]/55 to-transparent"
        />

        {/* Card Header with Official Logo */}
        <div className="space-y-3">
          <div className="flex items-center justify-end gap-3">
            <img
              src={profile.logoSrc}
              alt={profile.logoAlt}
              width={28}
              height={28}
              className="size-7 rounded object-contain shrink-0 opacity-95"
            />
          </div>

          <div className="space-y-1">
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-white">
              {isNetsecAdminFlow
                ? "Sign in to SparrowX NetSec"
                : effectiveMode === "signin"
                  ? `Sign in to ${profile.shortLabel}`
                  : `Create your SparrowX account`}
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {isNetsecAdminFlow
                ? "Authenticate with your SparrowX Admin account to access netsec.sparrowx.net."
                : effectiveMode === "signin"
                  ? `Continue with GitHub, Google, or email to open ${profile.domain}.`
                  : `One account grants access to ${profile.title} and all SparrowX Cloud services.`}
            </p>
          </div>

          {isNetsecAdminFlow ? (
            <div
              role="status"
              className="rounded-xl border border-white/[0.14] bg-black px-3.5 py-3 space-y-1"
            >
              <div className="flex items-center gap-2 text-xs font-mono font-semibold uppercase tracking-[0.14em] text-white">
                <Lock className="size-3.5 text-zinc-300 shrink-0" aria-hidden="true" />
                <span>Restricted · SparrowX Admin Only</span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Public sign-up is disabled for NetSec. Authorized SparrowX administrators only.
              </p>
            </div>
          ) : (
            /* Paymenter-style Segmented Sign In / Create Account Tabs */
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.1] bg-[#06070A]/90 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveMode === "signin"}
                onClick={() => {
                  setMode("signin");
                  setError("");
                  setShowForgotHelp(false);
                }}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  effectiveMode === "signin"
                    ? "bg-white text-[#06070A]"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveMode === "register"}
                onClick={() => {
                  setMode("register");
                  setError("");
                  setShowForgotHelp(false);
                }}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  effectiveMode === "register"
                    ? "bg-white text-[#06070A]"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Create Account
              </button>
            </div>
          )}
        </div>

        {/* Active Session Switcher */}
        {activeUser && (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-emerald-300">
                    Active Session
                  </p>
                  <span className="rounded border border-emerald-400/35 bg-emerald-400/15 px-1.5 py-0.2 font-mono text-[10px] font-bold text-emerald-200">
                    {formatUserUid(normalizeFiveDigitUid(activeUser.uid) ?? deriveFiveDigitUid(activeUser.email))}
                  </span>
                </div>
                <p className="text-xs font-medium text-white truncate">{activeUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOutExisting()}
                disabled={signingOut}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/10 cursor-pointer shrink-0 self-start sm:self-auto"
              >
                <LogOut className="size-3" aria-hidden="true" />
                <span>{signingOut ? "Signing out..." : "Switch Account"}</span>
              </button>
            </div>
            <a
              href={nextPath}
              className="w-full min-h-[42px] px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#05060A] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <span className="truncate">Continue as {activeUser.fullName || activeUser.email}</span>
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
            </a>
          </div>
        )}

        {(error || authError) && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
          >
            {error || authError}
          </div>
        )}

        {/* OAuth Providers */}
        <div className="space-y-2.5">
          {githubNotConfigured ? (
            <button
              type="button"
              disabled
              title="Temporarily unavailable"
              className="w-full h-11 rounded-lg bg-white/80 text-zinc-900 inline-flex items-center justify-center gap-2.5 text-sm font-semibold opacity-60 cursor-not-allowed"
            >
              <GitHubBrandIcon className="size-4" />
              <span>Continue with GitHub</span>
            </button>
          ) : (
            <a
              href={githubUrl}
              className="w-full h-11 rounded-lg bg-gradient-to-r from-[#FFF7ED] via-[#FFFFFF] to-[#EFF6FF] hover:from-white hover:to-white text-[#06070A] inline-flex items-center justify-center gap-2.5 text-sm font-semibold shadow-sm transition-all"
            >
              <GitHubBrandIcon className="size-4" />
              <span>Continue with GitHub</span>
            </a>
          )}

          {googleNotConfigured ? (
            <button
              type="button"
              disabled
              title="Temporarily unavailable"
              className="w-full h-11 rounded-lg border border-white/15 bg-white/[0.04] text-zinc-200 inline-flex items-center justify-center gap-2.5 text-sm font-medium opacity-60 cursor-not-allowed"
            >
              <GoogleBrandIcon className="size-4" />
              <span>Continue with Google</span>
            </button>
          ) : (
            <a
              href={googleUrl}
              className="w-full h-11 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] text-white inline-flex items-center justify-center gap-2.5 text-sm font-medium transition-colors"
            >
              <GoogleBrandIcon className="size-4" />
              <span>Continue with Google</span>
            </a>
          )}
        </div>

        <div className="relative flex items-center py-0.5">
          <div className="flex-1 border-t border-white/[0.08]" />
          <span className="px-3 text-[11px] font-mono uppercase text-zinc-500">or email</span>
          <div className="flex-1 border-t border-white/[0.08]" />
        </div>

        {/* Email / Password Form */}
        <form onSubmit={handleSubmit} className="space-y-3.5">
          {effectiveMode === "register" && (
            <div className="space-y-1.5">
              <label htmlFor="spx-login-fullname" className="text-xs font-medium text-zinc-300 block">
                Full Name
              </label>
              <div className="relative">
                <User
                  className="size-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="spx-login-fullname"
                  name="fullname"
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Atchu Kriz"
                  className="w-full h-11 rounded-lg border border-white/[0.12] bg-[#06070A]/90 focus:border-[#93B4FF]/60 focus:outline-none text-white placeholder:text-zinc-500 pl-9 pr-3 text-base sm:text-sm transition-colors"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="spx-login-email" className="text-xs font-medium text-zinc-300 block">
              Work Email
            </label>
            <div className="relative">
              <Mail
                className="size-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="spx-login-email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.in"
                className="w-full h-11 rounded-lg border border-white/[0.12] bg-[#06070A]/90 focus:border-[#93B4FF]/60 focus:outline-none text-white placeholder:text-zinc-500 pl-9 pr-3 text-base sm:text-sm transition-colors"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="spx-login-password" className="text-xs font-medium text-zinc-300 block">
                Password
              </label>
              {effectiveMode === "signin" && (
                <button
                  type="button"
                  onClick={() => setShowForgotHelp((v) => !v)}
                  className="text-[11px] text-[#93B4FF] hover:text-white transition-colors cursor-pointer"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <div className="relative">
              <Lock
                className="size-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="spx-login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete={effectiveMode === "signin" ? "current-password" : "new-password"}
                enterKeyHint="done"
                required
                minLength={effectiveMode === "register" ? 8 : 6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full h-11 rounded-lg border border-white/[0.12] bg-[#06070A]/90 focus:border-[#93B4FF]/60 focus:outline-none text-white placeholder:text-zinc-500 pl-9 pr-11 text-base sm:text-sm transition-colors"
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white size-9 grid place-items-center rounded cursor-pointer"
              >
                {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
              </button>
            </div>
          </div>

          {showForgotHelp && (
            <div
              role="status"
              className="rounded-lg border border-[#5B87FF]/30 bg-[#5B87FF]/10 px-3 py-2 text-[11px] text-zinc-200 leading-relaxed"
            >
              If you signed up using GitHub or Google, click the button above to enter instantly.
              For email-only password resets, contact{" "}
              <a href="mailto:support@sparrowx.net" className="text-[#93B4FF] underline underline-offset-2">
                support@sparrowx.net
              </a>{" "}
              from your registered address.
            </div>
          )}

          {effectiveMode === "signin" && (
            <label className="flex items-center gap-2 text-xs text-zinc-400 select-none cursor-pointer">
              <input
                type="checkbox"
                checked={rememberDevice}
                onChange={(e) => setRememberDevice(e.target.checked)}
                className="size-3.5 rounded border-white/20 bg-[#06070A] accent-[#5B87FF]"
              />
              <span>Remember this device</span>
            </label>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
          >
            <span>
              {loading
                ? "Authenticating..."
                : effectiveMode === "signin"
                  ? "Sign in with Email"
                  : "Create Account"}
            </span>
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </button>
        </form>

        {!isNetsecAdminFlow && (
          <div className="text-center text-xs text-zinc-400">
            {effectiveMode === "signin" ? (
              <>
                New to {profile.title}?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setError("");
                  }}
                  className="text-zinc-200 hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have a SparrowX account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("signin");
                    setError("");
                  }}
                  className="text-zinc-200 hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </SparrowxLoginLayout>
    </div>
  );
}
