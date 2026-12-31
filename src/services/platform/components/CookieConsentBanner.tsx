import { useEffect, useId, useState } from "react";
import {
  COOKIE_CONSENT_CHANGE_EVENT,
  COOKIE_CONSENT_OPEN_EVENT,
  type CookieConsentState,
  DEFAULT_UNDECIDED_CONSENT,
  purgeNonEssentialStorageAndCookies,
  readCookieConsent,
  saveCookieConsent,
} from "@/services/platform/lib/cookie-consent";

/**
 * Clean, accessible SparrowX Cookie & Browser Cache Consent Banner.
 * - Asks visitors before saving non-essential cookies, ad scripts, or local cache.
 * - Keeps strictly necessary HttpOnly auth & security cookies functional when signing in.
 * - Re-openable anytime via the footer "Cookie Settings" button.
 */
export function CookieConsentBanner() {
  const headingId = useId();
  const [consent, setConsent] = useState<CookieConsentState>(DEFAULT_UNDECIDED_CONSENT);
  const [visible, setVisible] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [draftPreferences, setDraftPreferences] = useState(true);
  const [draftAds, setDraftAds] = useState(false);
  const [cacheClearedNotice, setCacheClearedNotice] = useState(false);

  useEffect(() => {
    const current = readCookieConsent();
    setConsent(current);
    setDraftPreferences(current.decided ? current.preferences : true);
    setDraftAds(current.decided ? current.analyticsAds : false);
    setVisible(!current.decided);

    const onConsentChange = (ev: Event) => {
      const next = (ev as CustomEvent<CookieConsentState>).detail ?? readCookieConsent();
      setConsent(next);
      setDraftPreferences(next.decided ? next.preferences : true);
      setDraftAds(next.decided ? next.analyticsAds : false);
      if (next.decided) {
        setVisible(false);
        setManageOpen(false);
      }
    };

    const onOpenModal = () => {
      const latest = readCookieConsent();
      setConsent(latest);
      setDraftPreferences(latest.decided ? latest.preferences : true);
      setDraftAds(latest.decided ? latest.analyticsAds : false);
      setCacheClearedNotice(false);
      setManageOpen(true);
      setVisible(true);
    };

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === "spx_cookie_consent_v1") {
        const latest = readCookieConsent();
        setConsent(latest);
        if (latest.decided) {
          setVisible(false);
          setManageOpen(false);
        }
      }
    };

    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, onConsentChange);
    window.addEventListener(COOKIE_CONSENT_OPEN_EVENT, onOpenModal);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, onConsentChange);
      window.removeEventListener(COOKIE_CONSENT_OPEN_EVENT, onOpenModal);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  if (!visible) return null;

  const handleAcceptAll = () => {
    saveCookieConsent({ preferences: true, analyticsAds: true });
    setVisible(false);
    setManageOpen(false);
  };

  const handleEssentialOnly = () => {
    saveCookieConsent({ preferences: false, analyticsAds: false });
    setVisible(false);
    setManageOpen(false);
  };

  const handleSaveCustom = () => {
    saveCookieConsent({ preferences: draftPreferences, analyticsAds: draftAds });
    setVisible(false);
    setManageOpen(false);
  };

  const handleClearNonEssentialCache = () => {
    purgeNonEssentialStorageAndCookies({ purgePreferences: true, purgeAds: true });
    setCacheClearedNotice(true);
  };

  return (
    <aside
      role="region"
      aria-labelledby={headingId}
      className="fixed inset-x-0 bottom-0 z-[90] p-3 sm:p-4 pointer-events-none"
    >
      <div className="pointer-events-auto mx-auto max-w-4xl rounded-xl border border-white/15 bg-[#090B10]/96 text-zinc-100 shadow-2xl shadow-black/80 backdrop-blur-md">
        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5 min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#7DA4FF]">
                Cookies &amp; Browser Storage
              </p>
              <h2 id={headingId} className="text-sm sm:text-base font-semibold text-white">
                Choose what SparrowX can save in your browser
              </h2>
              <p className="text-xs sm:text-[13px] leading-relaxed text-zinc-400">
                We ask before saving cookies or local cache. Strictly necessary cookies are only
                used for secure sign-in and CSRF protection. Preference cache and ads stay off
                unless you allow them.{" "}
                <a
                  href="/privacy"
                  className="text-zinc-200 underline underline-offset-4 decoration-white/30 hover:text-white"
                >
                  Privacy Policy
                </a>
              </p>
            </div>

            {consent.decided && (
              <button
                type="button"
                onClick={() => {
                  setVisible(false);
                  setManageOpen(false);
                }}
                aria-label="Close cookie preferences"
                className="self-end sm:self-start rounded-md border border-white/10 px-2.5 py-1 text-xs text-zinc-400 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
              >
                Close
              </button>
            )}
          </div>

          {manageOpen && (
            <div className="rounded-lg border border-white/10 bg-[#05060A] p-3.5 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-4 pb-2.5 border-b border-white/[0.08]">
                <div className="space-y-0.5">
                  <p className="font-medium text-white">Essential Auth &amp; Security</p>
                  <p className="text-zinc-400">
                    HttpOnly Master SSO cookie &amp; OAuth CSRF state when you sign in. Never used
                    for tracking.
                  </p>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-emerald-400">Always active</span>
              </div>

              <label className="flex items-start justify-between gap-4 pb-2.5 border-b border-white/[0.08] cursor-pointer">
                <span className="space-y-0.5">
                  <span className="block font-medium text-white">Preferences &amp; Local Cache</span>
                  <span className="block text-zinc-400">
                    Remembers dashboard theme and non-sensitive workspace preferences across visits.
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={draftPreferences}
                  onChange={(e) => setDraftPreferences(e.target.checked)}
                  className="mt-1 size-4 accent-[#5B87FF] cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-start justify-between gap-4 cursor-pointer">
                <span className="space-y-0.5">
                  <span className="block font-medium text-white">Ads &amp; Optional Analytics</span>
                  <span className="block text-zinc-400">
                    Allows Google AdSense on free public pages and guides to help fund free tiers.
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={draftAds}
                  onChange={(e) => setDraftAds(e.target.checked)}
                  className="mt-1 size-4 accent-[#5B87FF] cursor-pointer shrink-0"
                />
              </label>

              <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleClearNonEssentialCache}
                  className="text-[11px] font-mono text-zinc-400 hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  Clear saved cache &amp; non-essential cookies
                </button>
                {cacheClearedNotice && (
                  <span className="text-[11px] font-mono text-emerald-400" role="status">
                    Non-essential cache cleared
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setManageOpen((prev) => !prev)}
              aria-expanded={manageOpen}
              className="min-h-10 rounded-lg border border-white/15 bg-transparent px-4 py-2 text-xs font-medium text-zinc-300 hover:text-white hover:border-white/30 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B87FF]"
            >
              {manageOpen ? "Hide Options" : "Manage Choices"}
            </button>
            <button
              type="button"
              onClick={handleEssentialOnly}
              className="min-h-10 rounded-lg border border-white/20 bg-white/[0.04] px-4 py-2 text-xs font-semibold text-white hover:bg-white/[0.09] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B87FF]"
            >
              Essential Only
            </button>
            {manageOpen ? (
              <button
                type="button"
                onClick={handleSaveCustom}
                className="min-h-10 rounded-lg bg-[#5B87FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4B77F0] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Save Preferences
              </button>
            ) : (
              <button
                type="button"
                onClick={handleAcceptAll}
                className="min-h-10 rounded-lg bg-[#5B87FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4B77F0] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Accept All
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
