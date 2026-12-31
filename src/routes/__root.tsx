import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportSparrowxError } from "@/services/support/lib/sparrowx-error-reporting";
import {
  ADSENSE_CLIENT,
  ConsentGatedAdSense,
} from "@/services/platform/lib/adsense";
import { useServiceFavicon } from "@/services/platform/lib/service-favicon";
import { clearSessionToken } from "@/services/platform/lib/advanced-features";
import {
  resolveAutoCorrectedPath,
  resolveCanonicalSubdomainRedirect,
} from "@/services/platform/lib/route-autocorrect";

const CookieConsentBanner = lazy(() =>
  import("@/services/platform/components/CookieConsentBanner").then((m) => ({
    default: m.CookieConsentBanner,
  })),
);

const GlobalEmailVerificationHost = lazy(() =>
  import("@/services/auth/components/EmailVerificationModal").then((m) => ({
    default: m.GlobalEmailVerificationHost,
  })),
);

const RowieSupportAssistant = lazy(() =>
  import("@/services/support/components/RowieSupportAssistant").then((m) => ({
    default: m.RowieSupportAssistant,
  })),
);

function NotFoundComponent() {
  const [targetPath, setTargetPath] = useState<string>("/");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const { hostname, pathname, search, protocol } = window.location;
    const subdomainRedirect = resolveCanonicalSubdomainRedirect(
      hostname,
      pathname,
      search,
      protocol.replace(":", ""),
    );
    if (subdomainRedirect && subdomainRedirect !== window.location.href) {
      setTargetPath(subdomainRedirect);
      window.location.replace(subdomainRedirect);
      return;
    }

    const corrected = resolveAutoCorrectedPath(pathname, hostname) || "/";
    const fullTarget = `${corrected}${search}`;
    setTargetPath(fullTarget);
    if (corrected !== pathname) {
      window.location.replace(fullTarget);
    }
  }, []);

  return (
    <div className="flex min-h-dvh items-center justify-center overflow-x-clip bg-background px-4 py-8">
      <div className="w-full max-w-md min-w-0 text-center space-y-4">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-primary">
          SparrowX Smart Route Recovery
        </p>
        <h1 className="text-2xl font-bold text-foreground">
          Redirecting you to the right page…
        </h1>
        <p className="text-sm text-muted-foreground break-words">
          Detected a mistyped path and auto-corrected it to{" "}
          <span className="font-mono text-foreground break-all">{targetPath}</span>.
        </p>
        <div className="pt-2">
          <Link
            to={targetPath.startsWith("/") ? targetPath : "/"}
            className="inline-flex min-h-[44px] items-center justify-center rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Continue now
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  useEffect(() => {
    reportSparrowxError(error, { boundary: "tanstack_root_error_component" });
    try {
      if (typeof window === "undefined") return;
      const msg = error instanceof Error ? error.message : String(error ?? "");
      const isChunkError =
        /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|Unable to preload CSS/i.test(
          msg,
        );
      if (isChunkError) {
        const key = "spx_chunk_reload_at";
        const last = Number(window.sessionStorage.getItem(key) || "0");
        if (!Number.isFinite(last) || Date.now() - last > 15_000) {
          window.sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
        }
      }
    } catch {
      // ignore storage/reload errors
    }
  }, [error]);

  return (
    <div className="flex min-h-dvh items-center justify-center overflow-x-clip bg-background px-4 py-8">
      <div className="max-w-lg w-full min-w-0 text-center space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Platform Service Initializing
        </h1>
        <p className="text-sm text-muted-foreground">
          The browser encountered an interrupted session state while rendering the dashboard.
        </p>

        <div className="pt-2 flex flex-col sm:flex-row sm:flex-wrap justify-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              try {
                if (typeof window !== "undefined") {
                  clearSessionToken();
                  window.localStorage.clear();
                  window.sessionStorage.clear();
                  void fetch("/api/auth/master-sso", { method: "DELETE", keepalive: true }).catch(() => {});
                  window.location.reload();
                  return;
                }
              } catch {
                // ignore
              }
              router.invalidate();
              reset();
            }}
            className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-all hover:bg-primary/90 shadow-sm"
          >
            Reset Session & Reload
          </button>

          <button
            type="button"
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center rounded-md border border-input bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Retry
          </button>
        </div>

        <div className="pt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs font-mono text-muted-foreground border-t border-border">
          <a href="https://netsec.sparrowx.net" className="hover:text-primary transition-colors">
            netsec.sparrowx.net (NetSec)
          </a>
          <span aria-hidden="true">·</span>
          <a href="https://db.sparrowx.net" className="hover:text-primary transition-colors">
            db.sparrowx.net (Database)
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "author", content: "SparrowX Technologies" },
      { name: "theme-color", content: "#000000" },
      { name: "google-adsense-account", content: ADSENSE_CLIENT },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.ico?v=5", sizes: "any" },
      { rel: "icon", type: "image/png", href: "/favicon-32x32.png?v=5", sizes: "32x32" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png?v=5", sizes: "180x180" },
      { rel: "manifest", href: "/site.webmanifest" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "dns-prefetch", href: "https://pagead2.googlesyndication.com" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Source+Code+Pro:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head suppressHydrationWarning>
        <HeadContent />
      </head>
      <body className="min-h-dvh overflow-x-clip" suppressHydrationWarning>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-black focus:shadow-xl"
        >
          Skip to main content
        </a>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function useSilentProductionConsole() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!import.meta.env.PROD) return;
    const noop = () => {};
    const methods = [
      "log",
      "info",
      "debug",
      "warn",
      "error",
      "trace",
      "table",
      "dir",
      "group",
      "groupCollapsed",
      "groupEnd",
    ] as const;
    for (const m of methods) {
      try {
        (window.console as unknown as Record<string, unknown>)[m] = noop;
      } catch {
        // ignore read-only console properties
      }
    }
  }, []);
}

function useGlobalScrollReveal() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const supportsNativeViewTimeline =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("(animation-timeline: view()) and (animation-range: entry)");

    if (!supportsNativeViewTimeline && typeof IntersectionObserver === "undefined") return;

    const observed = new WeakSet<Element>();
    const io = supportsNativeViewTimeline
      ? null
      : new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                entry.target.setAttribute("data-spx-reveal", "visible");
                io?.unobserve(entry.target);
              }
            }
          },
          { rootMargin: "0px 0px -6% 0px", threshold: 0.06 },
        );

    let rafId = 0;

    const scan = () => {
      rafId = 0;
      const vh = window.innerHeight || 900;
      const nodes = document.querySelectorAll("main section, section[id], article");
      // Batch DOM reads before DOM writes to prevent forced synchronous layout thrashing
      const toReveal: Element[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (!el || observed.has(el)) continue;
        observed.add(el);
        const rect = el.getBoundingClientRect();
        if (rect.top > vh * 0.92) {
          toReveal.push(el);
        }
      }
      for (let i = 0; i < toReveal.length; i++) {
        const el = toReveal[i]!;
        if (supportsNativeViewTimeline) {
          el.setAttribute("data-spx-scroll-reveal", "auto");
        } else {
          el.setAttribute("data-spx-reveal", "pending");
          io?.observe(el);
        }
      }
    };

    const scheduleScan = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(scan);
    };

    scheduleScan();

    const mo = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i]?.addedNodes;
        if (!added || added.length === 0) continue;
        for (let j = 0; j < added.length; j++) {
          const node = added[j];
          if (!node || node.nodeType !== 1) continue;
          const el = node as Element;
          if (
            el.tagName === "SECTION" ||
            el.tagName === "ARTICLE" ||
            el.querySelector("section, article")
          ) {
            scheduleScan();
            return;
          }
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      mo.disconnect();
      io?.disconnect();
    };
  }, []);
}

function useGlobalErrorWebhookCapture() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const seenMap = new Map<string, number>();
    const COOLDOWN_MS = 5 * 60_000;
    const IGNORE_RE =
      /ResizeObserver loop|^Script error\.?$|AbortError|The operation was aborted|The user aborted a request|(?:chrome|moz|safari-web)-extension:\/\//i;

    const dispatchError = (err: unknown, mechanism: string, extra?: Record<string, unknown>) => {
      if (err == null) return;
      const msg = err instanceof Error ? err.message : String(err || "").trim();
      if (!msg) return;
      const fname = typeof extra?.Filename === "string" ? extra.Filename : "";
      if (IGNORE_RE.test(`${msg}\n${fname}`)) return;
      if (fname && /^(?:chrome|moz|safari-web)-extension:\/\//i.test(fname)) return;
      const sig = `${mechanism}:${window.location.pathname}:${msg.slice(0, 120)}`;
      const now = Date.now();
      const prev = seenMap.get(sig);
      if (prev && now - prev < COOLDOWN_MS) return;
      seenMap.set(sig, now);
      reportSparrowxError(err, { mechanism, ...extra });
    };

    const onError = (event: ErrorEvent) => {
      // Ignore resource load errors on <img>/<script> tags without an Error object
      if (!event.error && !event.message) return;
      dispatchError(event.error ?? event.message, "window.onerror", {
        Filename: event.filename || window.location.pathname,
        Line: event.lineno,
      });
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      dispatchError(event.reason, "window.unhandledrejection");
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, []);
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({
    select: (s) => s.location.pathname,
  });
  const [clientWidgetsReady, setClientWidgetsReady] = useState(false);
  useSilentProductionConsole();
  useServiceFavicon();
  useGlobalScrollReveal();
  useGlobalErrorWebhookCapture();

  useEffect(() => {
    setClientWidgetsReady(true);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      {clientWidgetsReady && (
        <>
          <ConsentGatedAdSense pathname={pathname} />
          <Suspense fallback={null}>
            <CookieConsentBanner />
            <GlobalEmailVerificationHost />
            <RowieSupportAssistant />
          </Suspense>
        </>
      )}
    </QueryClientProvider>
  );
}
