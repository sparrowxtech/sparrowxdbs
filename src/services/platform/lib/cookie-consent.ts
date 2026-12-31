/**
 * SparrowX First-Party Cookie & Browser Storage Consent Manager.
 *
 * - Never saves non-essential cookies, ad scripts (Google AdSense), or persistent
 *   UI preference caches until the visitor makes an explicit choice.
 * - Strictly necessary authentication/security cookies (`spx_master_sso`, CSRF
 *   OAuth state) are scoped cleanly and only written when the user explicitly
 *   signs in.
 * - Persists the user's consent decision in a minimal first-party cookie
 *   (`spx_cookie_consent`, shared across `*.sparrowx.net`) + localStorage mirror
 *   only AFTER the user interacts with the consent prompt.
 */

export const COOKIE_CONSENT_COOKIE_NAME = "spx_cookie_consent";
export const COOKIE_CONSENT_STORAGE_KEY = "spx_cookie_consent_v1";
export const COOKIE_CONSENT_CHANGE_EVENT = "sparrowx:cookie-consent-changed";
export const COOKIE_CONSENT_OPEN_EVENT = "sparrowx:cookie-consent-open";
export const COOKIE_CONSENT_VERSION = 1;
const COOKIE_CONSENT_TTL_SECONDS = 60 * 60 * 24 * 180; // 180 days

export interface CookieConsentState {
  version: number;
  decided: boolean;
  /** Strictly necessary HttpOnly sign-in, CSRF & security cookies (always on). */
  essential: true;
  /** Persistent UI preferences (theme) and non-sensitive workspace caches. */
  preferences: boolean;
  /** Google AdSense and optional analytics/diagnostics cookies. */
  analyticsAds: boolean;
  updatedAt: string | null;
}

export const DEFAULT_UNDECIDED_CONSENT: CookieConsentState = {
  version: COOKIE_CONSENT_VERSION,
  decided: false,
  essential: true,
  preferences: false,
  analyticsAds: false,
  updatedAt: null,
};

function resolveConsentCookieDomain(): string {
  if (typeof window === "undefined") return "";
  const host = window.location.hostname.toLowerCase();
  if (host === "sparrowx.net" || host.endsWith(".sparrowx.net")) {
    return "; Domain=.sparrowx.net";
  }
  return "";
}

function readRawCookie(name: string): string | null {
  if (typeof document === "undefined" || !document.cookie) return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    const raw = trimmed.slice(prefix.length).trim();
    if (!raw) continue;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

function parseConsentPayload(raw: string | null): CookieConsentState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CookieConsentState>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.decided !== true ||
      parsed.version !== COOKIE_CONSENT_VERSION
    ) {
      return null;
    }
    return {
      version: COOKIE_CONSENT_VERSION,
      decided: true,
      essential: true,
      preferences: Boolean(parsed.preferences),
      analyticsAds: Boolean(parsed.analyticsAds),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return null;
  }
}

/**
 * Reads the current cookie/cache consent state.
 * Defaults to undecided (`preferences: false`, `analyticsAds: false`) until
 * the visitor makes an explicit choice.
 */
export function readCookieConsent(): CookieConsentState {
  if (typeof window === "undefined") return DEFAULT_UNDECIDED_CONSENT;

  const fromCookie = parseConsentPayload(readRawCookie(COOKIE_CONSENT_COOKIE_NAME));
  if (fromCookie) return fromCookie;

  try {
    const fromStorage = parseConsentPayload(
      window.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY),
    );
    if (fromStorage) return fromStorage;
  } catch {
    // Ignore restricted storage environments
  }

  return DEFAULT_UNDECIDED_CONSENT;
}

export function hasConsentDecision(): boolean {
  return readCookieConsent().decided;
}

/** Returns true only when the visitor explicitly opted into preference/cache storage. */
export function canUsePreferenceStorage(): boolean {
  const state = readCookieConsent();
  return state.decided && state.preferences;
}

/** Returns true only when the visitor explicitly opted into Ads & Analytics cookies. */
export function canUseAdsAndAnalytics(): boolean {
  const state = readCookieConsent();
  return state.decided && state.analyticsAds;
}

const NON_ESSENTIAL_STORAGE_KEYS = [
  "spx_dashboard_theme",
  "sparrowx_incidents",
  "sparrowx_webhooks",
  "sparrowx_timeline",
] as const;

const NON_ESSENTIAL_STORAGE_PREFIXES = [
  "sparrowx_provisioned_db_",
  "spx_dev_db_conn_",
  "spx_cache_",
] as const;

const ESSENTIAL_COOKIE_NAMES = new Set([
  COOKIE_CONSENT_COOKIE_NAME,
  "spx_master_sso",
  "spx_unified_session",
  "spx_oauth_state",
  "sparrowx_session",
]);

function expireClientCookieEverywhere(name: string): void {
  if (typeof document === "undefined") return;
  const domainAttr = resolveConsentCookieDomain();
  const secureAttr =
    typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  const expiry = "Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
  document.cookie = `${name}=; Path=/; ${expiry}; SameSite=Lax${secureAttr}`;
  if (domainAttr) {
    document.cookie = `${name}=; Path=/; ${expiry}; SameSite=Lax${domainAttr}${secureAttr}`;
  }
}

/**
 * Purges non-essential local caches, removes Google AdSense script tags,
 * and expires non-essential client cookies when the visitor declines them.
 */
export function purgeNonEssentialStorageAndCookies(opts?: {
  purgePreferences?: boolean;
  purgeAds?: boolean;
}): void {
  const purgePreferences = opts?.purgePreferences ?? true;
  const purgeAds = opts?.purgeAds ?? true;

  if (typeof window !== "undefined" && purgePreferences) {
    try {
      for (const key of NON_ESSENTIAL_STORAGE_KEYS) {
        window.localStorage.removeItem(key);
        window.sessionStorage.removeItem(key);
      }
      const removeKeys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && NON_ESSENTIAL_STORAGE_PREFIXES.some((p) => k.startsWith(p))) {
          removeKeys.push(k);
        }
      }
      for (const k of removeKeys) {
        window.localStorage.removeItem(k);
      }
    } catch {
      // Ignore storage restrictions
    }
  }

  if (typeof document !== "undefined" && purgeAds) {
    try {
      const adScripts = document.querySelectorAll(
        'script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]',
      );
      adScripts.forEach((node) => node.remove());
    } catch {
      // Ignore DOM errors
    }

    try {
      if (document.cookie) {
        for (const part of document.cookie.split(";")) {
          const eqIdx = part.indexOf("=");
          if (eqIdx === -1) continue;
          const name = part.slice(0, eqIdx).trim();
          if (!name || ESSENTIAL_COOKIE_NAMES.has(name)) continue;
          expireClientCookieEverywhere(name);
        }
      }
    } catch {
      // Ignore cookie parsing errors
    }
  }
}

/**
 * Saves the visitor's explicit cookie & browser cache consent decision across
 * `*.sparrowx.net` and notifies all mounted components (and other open tabs).
 */
export function saveCookieConsent(input: {
  preferences: boolean;
  analyticsAds: boolean;
}): CookieConsentState {
  const next: CookieConsentState = {
    version: COOKIE_CONSENT_VERSION,
    decided: true,
    essential: true,
    preferences: Boolean(input.preferences),
    analyticsAds: Boolean(input.analyticsAds),
    updatedAt: new Date().toISOString(),
  };

  if (typeof window !== "undefined") {
    const serialized = JSON.stringify(next);
    const domainAttr = resolveConsentCookieDomain();
    const secureAttr = window.location.protocol === "https:" ? "; Secure" : "";
    try {
      document.cookie = `${COOKIE_CONSENT_COOKIE_NAME}=${encodeURIComponent(serialized)}; Path=/; Max-Age=${COOKIE_CONSENT_TTL_SECONDS}; SameSite=Lax${domainAttr}${secureAttr}`;
    } catch {
      // Ignore cookie write errors in restricted contexts
    }
    try {
      window.localStorage.setItem(COOKIE_CONSENT_STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota errors
    }

    if (!next.preferences || !next.analyticsAds) {
      purgeNonEssentialStorageAndCookies({
        purgePreferences: !next.preferences,
        purgeAds: !next.analyticsAds,
      });
    }

    try {
      window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_CHANGE_EVENT, { detail: next }));
    } catch {
      // Ignore event dispatch errors
    }
  }

  return next;
}

/** Resets consent decision and purges non-essential cache & cookies. */
export function resetCookieConsentAndCache(): void {
  purgeNonEssentialStorageAndCookies({ purgePreferences: true, purgeAds: true });
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(COOKIE_CONSENT_STORAGE_KEY);
    } catch {
      // Ignore storage restrictions
    }
    expireClientCookieEverywhere(COOKIE_CONSENT_COOKIE_NAME);
    try {
      window.dispatchEvent(
        new CustomEvent(COOKIE_CONSENT_CHANGE_EVENT, { detail: DEFAULT_UNDECIDED_CONSENT }),
      );
    } catch {
      // Ignore event dispatch errors
    }
  }
}

/** Opens the Cookie & Cache Preferences UI from footer links or settings. */
export function openCookiePreferencesModal(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_OPEN_EVENT));
  } catch {
    // Ignore event dispatch errors
  }
}
