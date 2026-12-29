import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DASHBOARD_THEME_STORAGE_KEY,
  resolveDashboardTheme,
  useDashboardTheme,
} from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

function mockMatchMedia(prefersDark: boolean) {
  let matches = prefersDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const mm = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("dark") ? matches : !matches,
    media: query,
    onchange: null,
    addEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => listeners.add(cb),
    removeEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => listeners.delete(cb),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
  Object.defineProperty(window, "matchMedia", { value: mm, writable: true, configurable: true });
  return {
    setDark(next: boolean) {
      matches = next;
      const evt = { matches: next, media: "(prefers-color-scheme: dark)" } as MediaQueryListEvent;
      for (const cb of listeners) cb(evt);
    },
  };
}

function DashboardFixture() {
  const { preference, resolvedTheme } = useDashboardTheme(true);
  return (
    <div data-testid="dash-shell" data-dash-theme={resolvedTheme} data-pref={preference}>
      <DashboardThemeToggle compact />
    </div>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.spxDashTheme;
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  delete document.documentElement.dataset.spxDashTheme;
});

describe("Adaptive Dashboard Light & Dark Theme", () => {
  it("resolves theme strictly from preference or system preference", () => {
    expect(resolveDashboardTheme("system", true)).toBe("dark");
    expect(resolveDashboardTheme("system", false)).toBe("light");
    expect(resolveDashboardTheme("light", true)).toBe("light");
    expect(resolveDashboardTheme("dark", false)).toBe("dark");
  });

  it("adapts to OS preference on mount and removes root attribute on unmount", () => {
    const media = mockMatchMedia(false);
    const { unmount } = render(<DashboardFixture />);

    const shell = screen.getByTestId("dash-shell");
    expect(shell.getAttribute("data-dash-theme")).toBe("light");
    expect(shell.getAttribute("data-pref")).toBe("system");
    expect(document.documentElement.dataset.spxDashTheme).toBe("light");

    // OS switches to dark while following system
    act(() => {
      media.setDark(true);
    });
    expect(shell.getAttribute("data-dash-theme")).toBe("dark");
    expect(document.documentElement.dataset.spxDashTheme).toBe("dark");

    // Unmounting dashboard leaves public marketing pages unaffected
    unmount();
    expect(document.documentElement.dataset.spxDashTheme).toBeUndefined();
  });

  it("pins opposite override on toggle and clears storage when toggling back to OS preference", () => {
    mockMatchMedia(false); // OS is light
    render(<DashboardFixture />);

    const toggle = screen.getByTestId("dashboard-theme-toggle");
    const shell = screen.getByTestId("dash-shell");

    // Initial follows OS (light)
    expect(shell.getAttribute("data-dash-theme")).toBe("light");
    expect(window.localStorage.getItem(DASHBOARD_THEME_STORAGE_KEY)).toBeNull();

    // Click -> dark (differs from light OS -> pinned literally)
    fireEvent.click(toggle);
    expect(shell.getAttribute("data-dash-theme")).toBe("dark");
    expect(window.localStorage.getItem(DASHBOARD_THEME_STORAGE_KEY)).toBe("dark");

    // Click -> light (matches light OS -> clears override back to system)
    fireEvent.click(toggle);
    expect(shell.getAttribute("data-dash-theme")).toBe("light");
    expect(window.localStorage.getItem(DASHBOARD_THEME_STORAGE_KEY)).toBeNull();
  });

  it("syncs theme changes across tabs via window storage events", () => {
    mockMatchMedia(true); // OS is dark
    render(<DashboardFixture />);

    const shell = screen.getByTestId("dash-shell");
    expect(shell.getAttribute("data-dash-theme")).toBe("dark");

    act(() => {
      window.localStorage.setItem(DASHBOARD_THEME_STORAGE_KEY, "light");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: DASHBOARD_THEME_STORAGE_KEY,
          newValue: "light",
        }),
      );
    });
    expect(shell.getAttribute("data-dash-theme")).toBe("light");
    expect(document.documentElement.dataset.spxDashTheme).toBe("light");
  });
});
