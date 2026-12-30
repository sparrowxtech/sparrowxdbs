import { useEffect } from "react";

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

/**
 * Loads Google AdSense strictly while a FREE service page is mounted
 * (File Upload, Password Generator, Free Game Hosting) and removes the tag on
 * unmount so ads never appear on paid dashboards or enterprise routes.
 */
export function FreeServiceAdSense() {
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (
      document.querySelector(
        'script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]',
      )
    ) {
      return;
    }
    const selector = `script[data-sparrowx-adsense="${ADSENSE_CLIENT}"]`;
    const script = document.createElement("script");
    script.async = true;
    script.src = ADSENSE_SCRIPT_SRC;
    script.crossOrigin = "anonymous";
    script.setAttribute("data-sparrowx-adsense", ADSENSE_CLIENT);
    document.head.appendChild(script);
    return () => {
      const existing = document.head.querySelector(selector);
      if (existing) existing.remove();
    };
  }, []);

  return null;
}
