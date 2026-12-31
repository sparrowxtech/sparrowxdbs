import { useCallback, useEffect, useState } from "react";
import { readCookieConsent } from "@/services/platform/lib/cookie-consent";

export type DashboardThemePreference = "system" | "light" | "dark";
export type ResolvedDashboardTheme = "light" | "dark";

export const DASHBOARD_THEME_STORAGE_KEY = "spx_dashboard_theme";
const DASHBOARD_THEME_EVENT = "spx-dashboard-theme-change";

let activeDashboardMounts = 0;

function isPreferenceStorageOptedOut(): boolean {
  const consent = readCookieConsent();
  return consent.decided && !consent.preferences;
}

export function readStoredDashboardTheme(): DashboardThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(DASHBOARD_THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark") return raw;
  } catch {
    // Storage may be blocked in restricted browsing contexts
  }
  return "system";
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return true;
  }
}

export function resolveDashboardTheme(
  preference: DashboardThemePreference,
  systemPrefersDark: boolean,
): ResolvedDashboardTheme {
  if (preference === "light" || preference === "dark") return preference;
  return systemPrefersDark ? "dark" : "light";
}

function syncRootDashboardThemeAttribute(resolved: ResolvedDashboardTheme): void {
  if (typeof document === "undefined") return;
  if (activeDashboardMounts > 0) {
    document.documentElement.dataset.spxDashTheme = resolved;
  } else {
    delete document.documentElement.dataset.spxDashTheme;
  }
}

function acquireDashboardThemeMount(resolved: ResolvedDashboardTheme): void {
  activeDashboardMounts += 1;
  syncRootDashboardThemeAttribute(resolved);
}

function releaseDashboardThemeMount(): void {
  activeDashboardMounts = Math.max(0, activeDashboardMounts - 1);
  if (activeDashboardMounts === 0 && typeof document !== "undefined") {
    delete document.documentElement.dataset.spxDashTheme;
  }
}

function emitDashboardThemeChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DASHBOARD_THEME_EVENT));
}

export function setDashboardThemePreference(preference: DashboardThemePreference): void {
  if (typeof window !== "undefined") {
    try {
      if (preference === "system" || isPreferenceStorageOptedOut()) {
        window.localStorage.removeItem(DASHBOARD_THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(DASHBOARD_THEME_STORAGE_KEY, preference);
      }
    } catch {
      // Ignore storage write errors while still broadcasting the preference change
    }
  }
  emitDashboardThemeChange();
}

/**
 * Two-state adaptive toggle matching Modern Web Guidance:
 * - Target = opposite of currently rendered theme.
 * - If target differs from the current OS preference, persist literal "light" or "dark"
 *   (unless the visitor explicitly opted out of preference cookies/storage).
 * - If target matches the current OS preference, clear storage so it follows the system again.
 */
export function toggleDashboardTheme(): ResolvedDashboardTheme {
  const systemDark = getSystemPrefersDark();
  const currentPref = readStoredDashboardTheme();
  const currentResolved = resolveDashboardTheme(currentPref, systemDark);
  const target: ResolvedDashboardTheme = currentResolved === "dark" ? "light" : "dark";
  const systemResolved: ResolvedDashboardTheme = systemDark ? "dark" : "light";

  if (typeof window !== "undefined") {
    try {
      if (target === systemResolved || isPreferenceStorageOptedOut()) {
        window.localStorage.removeItem(DASHBOARD_THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(DASHBOARD_THEME_STORAGE_KEY, target);
      }
    } catch {
      // Ignore storage errors
    }
  }

  if (activeDashboardMounts > 0 && typeof document !== "undefined") {
    document.documentElement.dataset.spxDashTheme = target;
  }
  emitDashboardThemeChange();
  return target;
}

export interface DashboardThemeState {
  preference: DashboardThemePreference;
  resolvedTheme: ResolvedDashboardTheme;
  isDark: boolean;
  toggleTheme: () => void;
  setPreference: (pref: DashboardThemePreference) => void;
}

export function useDashboardTheme(active = true): DashboardThemeState {
  const [preference, setPrefState] = useState<DashboardThemePreference>(() =>
    readStoredDashboardTheme(),
  );
  const [systemDark, setSystemDark] = useState<boolean>(() => getSystemPrefersDark());

  const resolvedTheme = resolveDashboardTheme(preference, systemDark);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const syncFromStorage = () => {
      setPrefState(readStoredDashboardTheme());
      setSystemDark(getSystemPrefersDark());
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === DASHBOARD_THEME_STORAGE_KEY) {
        syncFromStorage();
      }
    };

    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const onMediaChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };

    syncFromStorage();
    window.addEventListener("storage", onStorage);
    window.addEventListener(DASHBOARD_THEME_EVENT, syncFromStorage);
    media?.addEventListener?.("change", onMediaChange);

    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(DASHBOARD_THEME_EVENT, syncFromStorage);
      media?.removeEventListener?.("change", onMediaChange);
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    acquireDashboardThemeMount(resolvedTheme);
    return () => {
      releaseDashboardThemeMount();
    };
    // Acquire once per active mount; subsequent theme changes update the attribute directly below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    document.documentElement.dataset.spxDashTheme = resolvedTheme;
  }, [active, resolvedTheme]);

  const toggleTheme = useCallback(() => {
    const next = toggleDashboardTheme();
    const sysDark = getSystemPrefersDark();
    setSystemDark(sysDark);
    setPrefState(readStoredDashboardTheme());
    if (active && typeof document !== "undefined") {
      document.documentElement.dataset.spxDashTheme = next;
    }
  }, [active]);

  const setPreference = useCallback(
    (nextPref: DashboardThemePreference) => {
      setDashboardThemePreference(nextPref);
      setPrefState(nextPref);
      if (active && typeof document !== "undefined") {
        document.documentElement.dataset.spxDashTheme = resolveDashboardTheme(
          nextPref,
          getSystemPrefersDark(),
        );
      }
    },
    [active],
  );

  return {
    preference,
    resolvedTheme,
    isDark: resolvedTheme === "dark",
    toggleTheme,
    setPreference,
  };
}
