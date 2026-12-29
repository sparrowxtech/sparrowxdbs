import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SparrowxLoginPage } from "@/routes/login";
import { DeployAppShell } from "@/services/deploy/components/DeployAppShell";
import { resolveLoginServiceProfile } from "@/services/auth/lib/login-service-profiles";

describe("Unified SparrowX Login Branding & Service Context", () => {
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    cleanup();
  });

  it("renders official SparrowX & Game Hosting logos, Master Page backdrop, and left service explanation for /game/dashboard", () => {
    const { container } = render(<SparrowxLoginPage initialNextPath="/game/dashboard" />);

    // Master backdrop shell mounted with pure visual canvas only (no floating side telemetry boxes)
    expect(container.querySelector('[data-spx-login-shell="master-backdrop"]')).not.toBeNull();
    expect(container.querySelector(".spx-gutter-node")).toBeNull();
    expect(container.innerHTML).not.toContain("kernel-filter");
    expect(container.innerHTML).not.toContain("kvm-compute");

    // Official logos rendered (header + left service emblem + auth card) and ZERO placeholder triangle SVG
    const imgs = Array.from(container.querySelectorAll("img"));
    expect(imgs.some((img) => img.getAttribute("src") === "/sparrowx-logo.png")).toBe(true);
    expect(imgs.some((img) => img.getAttribute("src") === "/logos/sparrowx-main.png")).toBe(true);
    expect(container.innerHTML).not.toContain("M12 3L21 19H3L12 3Z");

    // Left panel clearly explains what they are logging into
    expect(screen.getByText(/Signing in to/i)).toBeDefined();
    expect(screen.getAllByText(/game\.sparrowx\.net/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/321\+ Ready Game & App Presets/i)).toBeDefined();
    expect(screen.getAllByText(/Master Auto-Fix Diagnostics/i).length).toBeGreaterThan(0);

    // Dynamic footer copy no longer hardcodes "New to SparrowX Deploy?"
    expect(screen.getByText(/New to SparrowX Game Hosting\?/i)).toBeDefined();
    expect(screen.queryByText(/New to SparrowX Deploy\?/i)).toBeNull();
  });

  it("switches left-side service explanation and logo cleanly for Cloud Infra and Cloud DB", () => {
    const { container, rerender } = render(<SparrowxLoginPage initialNextPath="/infra/dashboard" />);
    expect(screen.getAllByText(/infra\.sparrowx\.net/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Ultra-Smart VPS, VDS & RDP Auto-Fix/i)).toBeDefined();
    expect(screen.getByText(/New to SparrowX Cloud Infra\?/i)).toBeDefined();
    expect(
      Array.from(container.querySelectorAll("img")).some(
        (img) => img.getAttribute("src") === "/logos/sparrowx-silver.png",
      ),
    ).toBe(true);

    rerender(<SparrowxLoginPage initialNextPath="/db" />);
    expect(screen.getAllByText(/db\.sparrowx\.net/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Native Realtime Streaming/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/New to SparrowX Cloud DB\?/i)).toBeDefined();
    expect(
      Array.from(container.querySelectorAll("img")).some(
        (img) => img.getAttribute("src") === "/logos/sparrowx-db.png",
      ),
    ).toBe(true);
  });

  it("resolves service profiles by either route path or subdomain hostname", () => {
    expect(resolveLoginServiceProfile("/game/dashboard").id).toBe("game");
    expect(resolveLoginServiceProfile("/", "game.sparrowx.net").id).toBe("game");
    expect(resolveLoginServiceProfile("/infra").id).toBe("infra");
    expect(resolveLoginServiceProfile("/", "infra.sparrowx.net").id).toBe("infra");
    expect(resolveLoginServiceProfile("/db").id).toBe("db");
    expect(resolveLoginServiceProfile("/shield").id).toBe("master");
    expect(resolveLoginServiceProfile("/", "sec.sparrowx.net").id).toBe("master");
    expect(resolveLoginServiceProfile("/deploy").id).toBe("deploy");
    expect(resolveLoginServiceProfile("/gateway").id).toBe("gateway");
    expect(resolveLoginServiceProfile("/").id).toBe("master");
  });
});

describe("SparrowX Deploy Shell Branding", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the official SparrowX logo and zero placeholder triangle SVG in DeployAppShell", () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    } as Response);

    try {
      const { container } = render(
        <DeployAppShell
          user={{
            id: "u1",
            email: "dev@sparrowx.net",
            fullName: "Dev User",
            role: "client",
            tenantId: null,
          }}
          activeNav="overview"
        >
          <div>content</div>
        </DeployAppShell>,
      );

      const imgs = Array.from(container.querySelectorAll("img"));
      expect(imgs.some((img) => img.getAttribute("src") === "/sparrowx-logo.png")).toBe(true);
      expect(container.innerHTML).not.toContain("M12 3L21 19H3L12 3Z");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
