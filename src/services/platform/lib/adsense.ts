import { useEffect } from "react";
import {
  COOKIE_CONSENT_CHANGE_EVENT,
  canUseAdsAndAnalytics,
} from "@/services/platform/lib/cookie-consent";

export const ADSENSE_CLIENT = "ca-pub-5926090831336748";
export const ADSENSE_SCRIPT_SRC =
  "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-5926090831336748";

export const ADSENSE_HEAD_META = [
  { name: "google-adsense-account", content: ADSENSE_CLIENT },
] as const;

export const ADSENSE_HEAD_SCRIPTS = [
  {
    async: true,
    src: ADSENSE_SCRIPT_SRC,
    crossOrigin: "anonymous",
  },
] as const;

/**
 * Approved public publisher/content/free-service routes allowed to load the
 * Google AdSense script. Never load AdSense on auth, billing, error, legal,
 * contact, API, or authenticated dashboard screens.
 */
const APPROVED_ADSENSE_STATIC_PATHS = new Set<string>([
  "/",
  "/guides",
  "/docs",
  "/free-hosting",
  "/game",
  "/story",
  "/drop",
]);

/**
 * Returns true strictly when Google AdSense may load on the given pathname.
 * Always keeps `<meta name="google-adsense-account">` in `<head>` for domain
 * ownership verification while restricting `adsbygoogle.js` to publisher content.
 */
export function shouldLoadAdSenseOnPath(pathname: string): boolean {
  if (!pathname) return false;
  const cleanPath =
    pathname
      .split("?")[0]
      ?.split("#")[0]
      ?.trim()
      .toLowerCase()
      .replace(/\/{2,}/g, "/")
      .replace(/\/+$/, "") || "/";

  if (APPROVED_ADSENSE_STATIC_PATHS.has(cleanPath)) {
    return true;
  }

  if (cleanPath.startsWith("/guides/") && cleanPath.length > "/guides/".length) {
    return true;
  }

  return false;
}

function mountAdSenseScript(): void {
  if (typeof document === "undefined") return;
  if (
    document.querySelector(
      'script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]',
    )
  ) {
    return;
  }
  const script = document.createElement("script");
  script.async = true;
  script.src = ADSENSE_SCRIPT_SRC;
  script.crossOrigin = "anonymous";
  script.setAttribute("data-sparrowx-adsense", ADSENSE_CLIENT);
  document.head.appendChild(script);
}

function unmountAdSenseScript(): void {
  if (typeof document === "undefined") return;
  const nodes = document.head.querySelectorAll(
    `script[data-sparrowx-adsense="${ADSENSE_CLIENT}"], script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]`,
  );
  nodes.forEach((node) => node.remove());
}

/**
 * Loads Google AdSense strictly on approved routes AND only after the visitor
 * explicitly grants Ads & Analytics cookie consent.
 */
export function ConsentGatedAdSense({ pathname }: { pathname: string }) {
  useEffect(() => {
    const allowedRoute = shouldLoadAdSenseOnPath(pathname);
    const sync = () => {
      if (allowedRoute && canUseAdsAndAnalytics()) {
        mountAdSenseScript();
      } else {
        unmountAdSenseScript();
      }
    };
    sync();
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
    };
  }, [pathname]);

  return null;
}

/**
 * Loads Google AdSense strictly while a FREE service page is mounted
 * (File Upload, Password Generator, Free Game Hosting) AND after cookie consent,
 * removing the tag on unmount so ads never appear on paid dashboards or enterprise routes.
 */
export function FreeServiceAdSense() {
  useEffect(() => {
    const sync = () => {
      if (canUseAdsAndAnalytics()) {
        mountAdSenseScript();
      } else {
        unmountAdSenseScript();
      }
    };
    sync();
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
      unmountAdSenseScript();
    };
  }, []);

  return null;
}
