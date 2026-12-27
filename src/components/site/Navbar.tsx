import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { LayoutDashboard, LogIn, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSessionSummary } from "@/lib/portal.functions";
import { clearSessionToken, issueSignedSessionToken } from "@/lib/advanced-features";
import { checkMasterSsoStatus } from "@/lib/developer-connection";
import { buildMasterHref, buildProductHref } from "@/lib/routing";
import type { ServiceId } from "@/lib/services";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const LOGIN_HREF = "/login?next=%2Fgame%2Fdashboard";

export function GoogleGIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z" />
      <path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z" />
      <path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
    </svg>
  );
}

export function Brand() {
  return (
    <span className="inline-flex items-center gap-2 sm:gap-2.5 shrink-0 min-w-0">
      <img
        src="/logos/sparrowx-main.png"
        alt="SparrowX Game Hosting logo"
        width={34}
        height={34}
        fetchPriority="high"
        decoding="async"
        className="size-7.5 sm:size-8.5 object-contain shrink-0 drop-shadow-[0_4px_12px_rgba(255,255,255,0.2)] transition-transform duration-200 group-hover:scale-105"
      />
      <span className="font-sans text-sm sm:text-base font-bold tracking-tight text-white">
        SparrowX
      </span>
      <span className="hidden xs:inline-block sm:inline-block px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono font-semibold uppercase tracking-wider text-emerald-300">
        GAME
      </span>
    </span>
  );
}

export function useSessionSummary() {
  return useQuery({
    queryKey: ["session-summary"],
    queryFn: async () => {
      const serverSummary = await getSessionSummary().catch(() => null);
      if (serverSummary) return serverSummary;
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
        return {
          id: sso.id,
          email: sso.email,
          username: sso.fullName || sso.email.split("@")[0] || "Player",
          avatarUrl: null as string | null,
        };
      }
      if (ssoStatus.status === "unauthenticated") {
        clearSessionToken();
      }
      return null;
    },
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
}

export function Navbar({
  service: _service,
  onService: _onService,
}: {
  service?: ServiceId;
  onService?: (s: ServiceId) => void;
}) {
  const { data: me } = useSessionSummary();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const navLinkClass =
    "hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 rounded-sm";

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.06] bg-[#05060a]/85 backdrop-blur-xl pt-safe">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 sm:gap-4 px-3.5 sm:px-5 py-2.5 sm:py-3">
        <Link
          to="/game"
          search={{}}
          aria-label="SparrowX Game Hosting home"
          className="group rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
        >
          <Brand />
        </Link>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
          <a href="#catalog" className={navLinkClass}>
            Games &amp; Apps
          </a>
          <a href="#features" className={navLinkClass}>
            Features
          </a>
          <a href="#performance" className={navLinkClass}>
            Benchmarks
          </a>
          <a href={buildProductHref("netsec")} className={navLinkClass}>
            DDoS Protection
          </a>
          <a href={buildMasterHref("/")} className={navLinkClass}>
            SparrowX Cloud
          </a>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <DashboardThemeToggle compact />
          {me ? (
            <Button asChild variant="ivory" size="sm" className="min-h-[40px] sm:h-9 rounded-xl px-3 sm:px-4 text-xs sm:text-sm font-semibold">
              <Link to="/game/dashboard" search={{}}>
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-zinc-900 text-xs font-bold text-white">
                  {me.username.slice(0, 1).toUpperCase()}
                </span>
                <span>Client Area</span>
                <LayoutDashboard className="size-3.5 sm:hidden" aria-hidden="true" />
              </Link>
            </Button>
          ) : (
            <Button asChild variant="ivory" size="sm" className="min-h-[40px] sm:h-9 rounded-xl px-3.5 sm:px-4 text-xs sm:text-sm font-semibold">
              <a href={LOGIN_HREF}>
                <LogIn className="size-4" aria-hidden="true" />
                <span>Sign In</span>
              </a>
            </Button>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileOpen}
            aria-controls="game-mobile-nav"
            className="md:hidden inline-flex size-11 items-center justify-center rounded-xl border border-white/15 bg-white/[0.04] text-white hover:bg-white/[0.08] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          >
            {mobileOpen ? (
              <X className="size-4" aria-hidden="true" />
            ) : (
              <Menu className="size-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          id="game-mobile-nav"
          aria-label="Mobile navigation"
          className="md:hidden border-t border-white/[0.08] bg-[#05060a]/98 backdrop-blur-xl px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-1 text-sm font-medium text-slate-200 max-h-[calc(100dvh-60px)] overflow-y-auto"
        >
          <a
            href="#catalog"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center rounded-lg px-3 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            Games &amp; Apps
          </a>
          <a
            href="#features"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center rounded-lg px-3 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            Features
          </a>
          <a
            href="#performance"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center rounded-lg px-3 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            Benchmarks
          </a>
          <a
            href={buildProductHref("netsec")}
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center rounded-lg px-3 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            DDoS Protection
          </a>
          <a
            href={buildMasterHref("/")}
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center rounded-lg px-3 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            SparrowX Cloud
          </a>
        </nav>
      )}
    </header>
  );
}
