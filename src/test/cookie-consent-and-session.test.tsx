import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CookieConsentBanner } from "@/services/platform/components/CookieConsentBanner";
import { ConsentGatedAdSense } from "@/services/platform/lib/adsense";
import {
  COOKIE_CONSENT_STORAGE_KEY,
  canUseAdsAndAnalytics,
  canUsePreferenceStorage,
  readCookieConsent,
  resetCookieConsentAndCache,
  saveCookieConsent,
} from "@/services/platform/lib/cookie-consent";
import {
  clearSessionToken,
  issueSignedSessionToken,
  verifySessionToken,
} from "@/services/platform/lib/advanced-features";
import {
  cacheDeveloperConnection,
  getCachedDeveloperConnection,
} from "@/services/gateway/lib/developer-connection";
import { DASHBOARD_THEME_STORAGE_KEY, setDashboardThemePreference } from "@/services/platform/lib/dashboard-theme";

describe("Cookie Consent, Cache Hygiene & Session Hardening", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetCookieConsentAndCache();
    clearSessionToken();
    document.head
      .querySelectorAll('script[src*="pagead2.googlesyndication.com"]')
      .forEach((n) => n.remove());
  });

  afterEach(() => {
    resetCookieConsentAndCache();
    clearSessionToken();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("blocks non-essential preferences and Google AdSense before visitor gives cookie consent", () => {
    expect(readCookieConsent().decided).toBe(false);
    expect(canUsePreferenceStorage()).toBe(false);
    expect(canUseAdsAndAnalytics()).toBe(false);

    render(<ConsentGatedAdSense pathname="/" />);
    expect(
      document.head.querySelector('script[src*="pagead2.googlesyndication.com"]'),
    ).toBeNull();
  });

  it("renders CookieConsentBanner on first visit and enforces Essential Only vs Accept All", () => {
    window.localStorage.setItem(DASHBOARD_THEME_STORAGE_KEY, "light");
    window.localStorage.setItem("sparrowx_provisioned_db_TNT-1", '{"dbName":"stale"}');

    render(
      <>
        <ConsentGatedAdSense pathname="/" />
        <CookieConsentBanner />
      </>,
    );

    expect(
      screen.getByText(/Choose what SparrowX can save in your browser/i),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Essential Only/i }));

    expect(readCookieConsent()).toMatchObject({
      decided: true,
      essential: true,
      preferences: false,
      analyticsAds: false,
    });
    expect(window.localStorage.getItem(DASHBOARD_THEME_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem("sparrowx_provisioned_db_TNT-1")).toBeNull();
    expect(
      document.head.querySelector('script[src*="pagead2.googlesyndication.com"]'),
    ).toBeNull();

    // Respects explicit opt-out when toggling theme
    setDashboardThemePreference("light");
    expect(window.localStorage.getItem(DASHBOARD_THEME_STORAGE_KEY)).toBeNull();

    // Accepting all enables AdSense on approved public route
    act(() => {
      saveCookieConsent({ preferences: true, analyticsAds: true });
    });
    expect(canUseAdsAndAnalytics()).toBe(true);
    expect(
      document.head.querySelector('script[src*="pagead2.googlesyndication.com"]'),
    ).not.toBeNull();
    expect(window.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY)).toContain('"analyticsAds":true');
  });

  it("handles Unicode UTF-8 names in session tokens without crashing and purges malformed tokens", () => {
    issueSignedSessionToken({
      id: "USR-UTF8",
      email: "builder@sparrowx.net",
      fullName: "Atchuth தமிழ் ✨",
      role: "client",
      tenantId: "TNT-UTF8",
    });

    const verified = verifySessionToken();
    expect(verified).not.toBeNull();
    expect(verified?.fullName).toBe("Atchuth தமிழ் ✨");

    // Corrupt both storage and cookie -> verifySessionToken must auto-purge them cleanly
    window.localStorage.setItem("sparrowx_auth_jwt_v1", "not-a-valid-token");
    document.cookie = "spx_unified_session=bad.payload.sig; Path=/; Max-Age=3600; SameSite=Lax";
    expect(verifySessionToken()).toBeNull();
    expect(window.localStorage.getItem("sparrowx_auth_jwt_v1")).toBeNull();
  });

  it("never stores plaintext DB passwords or connection strings in browser storage and clears cache on sign out", () => {
    cacheDeveloperConnection(
      {
        dbName: "spx_user_db",
        dbUser: "spx_u1",
        dbPassword: "super-secret-password",
        dbHost: "db.sparrowx.net",
        dbPort: 5432,
        connectionString: "postgresql://spx_u1:super-secret-password@db.sparrowx.net:5432/spx_user_db",
        tenantId: "TNT-99",
      },
      "TNT-99",
      "dev@sparrowx.net",
    );

    expect(window.localStorage.getItem("sparrowx_provisioned_db_TNT-99")).toBeNull();
    const rawSession = window.sessionStorage.getItem("sparrowx_provisioned_db_TNT-99") || "";
    expect(rawSession).not.toContain("super-secret-password");
    expect(rawSession).not.toContain("connectionString");

    const cached = getCachedDeveloperConnection("TNT-99", "dev@sparrowx.net");
    expect(cached?.dbName).toBe("spx_user_db");
    expect(cached?.dbPassword).toBeUndefined();

    clearSessionToken();
    expect(window.sessionStorage.getItem("sparrowx_provisioned_db_TNT-99")).toBeNull();
  });
});
