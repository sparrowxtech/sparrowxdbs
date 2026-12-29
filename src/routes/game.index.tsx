import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { Suspense, lazy, useEffect } from "react";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { Navbar } from "@/services/platform/components/site/Navbar";
import { Hero } from "@/services/platform/components/site/Hero";
import { GameHostingShowcase } from "@/services/game/components/GameHostingShowcase";
import { PlatformFeatures } from "@/services/platform/components/site/PlatformFeatures";
import { SparrowxCoinsMarketingBanner } from "@/services/billing/components/SparrowxCoinVisuals";
import { Footer } from "@/services/platform/components/site/Footer";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { SERVICE_IDS, SERVICES, type ServiceId } from "@/services/platform/lib/services";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/services/platform/lib/seo-profiles";
import { IAAS_ONLY_REVIEW_MODE, resolveComplianceRedirectTarget } from "@/services/security/lib/compliance-mode";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";

const Performance = lazy(() =>
  import("@/services/platform/components/site/Performance").then((m) => ({ default: m.Performance })),
);

const GAME_FONT_LINK = {
  rel: "stylesheet",
  href: "https://fonts.googleapis.com/css2?family=Unbounded:wght@500;600;700;800&family=Manrope:wght@400;500;600;700&display=swap",
};

type Search = { service?: ServiceId | undefined; auth_error?: string | undefined };

export const Route = createFileRoute("/game/")({
  beforeLoad: () => {
    if (IAAS_ONLY_REVIEW_MODE) {
      const target = resolveComplianceRedirectTarget();
      if (target.href) throw redirect({ href: target.href });
      throw redirect({ to: "/", replace: true });
    }
  },
  validateSearch: (s: Record<string, unknown>): Search => ({
    service: SERVICE_IDS.includes(s.service as ServiceId) ? (s.service as ServiceId) : undefined,
    auth_error: typeof s.auth_error === "string" ? s.auth_error.slice(0, 120) : undefined,
  }),
  head: () => {
    const base = buildRouteHeadFromProfile(SEO_PROFILES.game);
    return {
      ...base,
      links: [...(base.links ?? []), GAME_FONT_LINK],
    };
  },
  component: GameIndex,
});

function GameIndex() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/game/" });
  const { resolvedTheme: dashTheme } = useDashboardTheme(true);
  const service = SERVICES[search.service ?? "minecraft"];
  const setService = (id: ServiceId) =>
    navigate({ search: (prev) => ({ ...prev, service: id }), replace: true, resetScroll: false });

  useEffect(() => {
    if (search.auth_error) {
      const clean = search.auth_error
        .replace(/^[A-Z0-9_]+:\s*/i, "")
        .replace(/https?:\/\/\S+/gi, "")
        .trim();
      toast.error(clean || "Authentication error. Please sign in again.");
      navigate({
        search: (prev) => {
          const next = { ...prev };
          delete next.auth_error;
          return next;
        },
        replace: true,
        resetScroll: false,
      });
    }
  }, [search.auth_error, navigate]);

  if (isServiceTemporarilyDisabled("game")) {
    return <ServiceDisabledNotice service="game" />;
  }

  return (
    <div
      data-service={service.id}
      data-dash-theme={dashTheme}
      className="theme-game spx-dash-root min-h-screen overflow-x-clip bg-[#000000] text-foreground"
    >
      <Navbar service={service.id} onService={setService} />
      <main className="overflow-x-clip">
        <Hero service={service} onService={setService} />
        <div className="mx-auto max-w-7xl px-4 sm:px-5 pt-6">
          <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-4 sm:px-5 sm:py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-0.5">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Batch #1 Live · 60 Free Game Slots
              </p>
              <p className="text-sm font-semibold text-white">
                Deploy a free open.mp / SA-MP, Terraria, CS 1.6, Minecraft Bedrock, or PaperMC game server in India.
              </p>
            </div>
            <a
              href="/free-hosting"
              className="inline-flex min-h-[44px] sm:min-h-0 w-full sm:w-auto shrink-0 items-center justify-center rounded-xl bg-white px-4 py-2.5 sm:py-2 text-xs font-semibold text-black hover:bg-zinc-200 transition-colors"
            >
              Claim Free Server →
            </a>
          </div>
        </div>
        <GameHostingShowcase />
        <div className="mx-auto max-w-7xl px-4 sm:px-5 py-8 sm:py-12">
          <div className="relative">
            <SparrowxCoinsMarketingBanner
              variant="hero"
              ctaLabel="Top Up & Deploy with SparrowX Coins"
              ctaHref="/game/dashboard"
            />
          </div>
        </div>
        <PlatformFeatures />
        <div className="spx-defer-section border-t border-white/[0.06]">
          <Suspense fallback={<div id="performance" className="mx-auto max-w-7xl px-4 sm:px-5 py-16 sm:py-24 min-h-[360px] sm:min-h-[540px]" />}>
            <Performance service={service} />
          </Suspense>
        </div>
      </main>
      <Footer />
      <Toaster theme={dashTheme} position="bottom-right" />
    </div>
  );
}
