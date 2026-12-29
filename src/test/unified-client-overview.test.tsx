import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ClientPortalView } from "@/services/game/components/ClientAndAdminPortals";
import type { UnifiedClientOverview } from "@/services/platform/server/unified-client-services.server";

describe("Unified Main Client Area cross-service integration", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("fetches /api/client/overview and renders live Game Hosting servers, real coins balance, and connector badges", async () => {
    const mockOverview: UnifiedClientOverview = {
      ok: true,
      fetchedAt: "2026-12-03T18:00:00.000Z",
      user: {
        id: "USR-ATCHU",
        uid: "48291",
        email: "atchukriz@gmail.com",
        fullName: "Atchu Kriz",
        role: "admin",
        tenantId: "TNT-ATCHU",
      },
      wallet: {
        connected: true,
        coins: 221,
        credited: 500,
        netSpent: 279,
        refunded: 4389,
        pteroUsername: "atchukriz_ao24",
        panelUrl: "https://game.panel.sparrowx.net",
      },
      services: [
        {
          id: "game-srv-d154e228",
          kind: "game",
          platformLabel: "SparrowX Game Hosting",
          name: "sad",
          planName: "Popular RP · SAMP",
          status: "Active",
          endpoint: "game.panel.sparrowx.net/server/d154e228",
          specs: ["4 GB RAM", "2 vCPU", "35 GB NVMe"],
          priceCoins: 279,
          expiresAt: "2027-01-02T00:00:00.000Z",
          createdAt: "2026-12-03T00:25:00.000Z",
          dashboardUrl: "/game/dashboard",
          secondaryActionLabel: "Panel Console",
          secondaryActionUrl: "/api/game/panel-sso?next=%2Fserver%2Fd154e228",
        },
      ],
      subscriptions: [
        {
          id: "game-sub-1",
          kind: "game",
          platformLabel: "SparrowX Game Hosting",
          serviceName: "Popular RP (SAMP)",
          planName: "Popular RP",
          status: "Active",
          priceCoins: 279,
          expiresAt: "2027-01-02T00:00:00.000Z",
          dashboardUrl: "/game/dashboard",
        },
      ],
      connectors: {
        game: "connected",
        db: "connected",
        deploy: "connected",
        infra: "connected",
      },
    };

    const fetchMock = vi.fn().mockImplementation((url: string | URL) => {
      const s = String(url);
      if (s.includes("/api/client/overview")) {
        return Promise.resolve(
          new Response(JSON.stringify(mockOverview), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: false }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ClientPortalView
        activeNav="My Services"
        assets={[]}
        currentUser={{ email: "atchukriz@gmail.com", fullName: "Atchu Kriz" }}
        incidents={[]}
        onCreateTenant={vi.fn()}
        onDeleteTenant={vi.fn()}
        onGenerateReport={vi.fn()}
        onNavigate={vi.fn()}
        onOpenServiceSdk={vi.fn()}
        onRenameOrUpdateTenant={vi.fn()}
        onSelectTenant={vi.fn()}
        onSignOut={vi.fn()}
        onToggleTenantModule={vi.fn()}
        onUpdateUserProfile={vi.fn()}
        onVerifyTenantSdk={vi.fn()}
        protectedServices={[]}
        reports={[]}
        selectedTenantId={null}
        showToast={vi.fn()}
        tenants={[]}
        vulnerabilities={[]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("sad")).toBeTruthy();
    });
    expect(screen.getByText(/SparrowX Coins: 221/i)).toBeTruthy();
    expect(screen.getByText(/Popular RP · SAMP/i)).toBeTruthy();
    expect(screen.getByText("Panel Console")).toBeTruthy();
    expect(screen.queryByText("No active services yet")).toBeNull();
  });

  it("renders Unified Quick-Command KPI strip, category filters, search, degraded banner, and pre-filled billing/ticket actions", async () => {
    const dueSoon = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const mockOverview: UnifiedClientOverview = {
      ok: true,
      fetchedAt: new Date().toISOString(),
      user: {
        id: "USR-PRO",
        uid: "77889",
        email: "ops@sparrowx.net",
        fullName: "Ops Lead",
        role: "client",
        tenantId: "TNT-PRO",
      },
      wallet: {
        connected: true,
        coins: 1500,
        credited: 2500,
        netSpent: 1000,
        refunded: 0,
        pteroUsername: null,
        panelUrl: "https://game.panel.sparrowx.net",
      },
      services: [
        {
          id: "infra-1",
          kind: "infra",
          platformLabel: "SparrowX Cloud Infra",
          name: "prod-bom-vps-01",
          planName: "Xeon Gold-2",
          status: "Active",
          endpoint: "103.180.12.44",
          specs: ["4 vCPU", "8 GB RAM", "100 GB NVMe"],
          priceCoins: 839,
          expiresAt: dueSoon,
          createdAt: new Date().toISOString(),
          dashboardUrl: "/infra/dashboard",
          paymenterServiceId: "SVC-INFRA-1",
          invoiceId: "INV-101",
          invoiceNumber: "SPX-INV-2026-101",
          invoiceStatus: "unpaid",
          invoiceAmountInr: 839,
          daysUntilRenewal: 2,
          dueSoon: true,
          healthState: "warning",
        },
        {
          id: "db-1",
          kind: "db",
          platformLabel: "SparrowX Cloud DB",
          name: "core-postgres",
          planName: "Startup Postgres",
          status: "Active",
          endpoint: "db.sparrowx.net:5432/core",
          specs: ["PostgreSQL 16", "10 GB"],
          priceCoins: 399,
          expiresAt: null,
          createdAt: new Date().toISOString(),
          dashboardUrl: "/db",
          paymenterServiceId: "SVC-DB-1",
          invoiceStatus: "paid",
          healthState: "healthy",
        },
      ],
      subscriptions: [],
      connectors: {
        game: "connected",
        db: "connected",
        deploy: "connected",
        infra: "connected",
      },
      billing: {
        connected: true,
        degraded: true,
        degradedReason: "Paymenter upstream is in read-only fallback mode.",
        unpaidInvoicesCount: 1,
        unpaidInvoicesTotalInr: 839,
        openTicketsCount: 2,
        nextRenewalAt: dueSoon,
        dueSoonCount: 1,
      },
    };

    const showToast = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string | URL) => {
        const s = String(url);
        if (s.includes("/api/client/overview")) {
          return Promise.resolve(
            new Response(JSON.stringify(mockOverview), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        if (s.includes("/api/billing/dashboard")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                email: "ops@sparrowx.net",
                userUid: "77889",
                memberStatus: "active",
                kpis: {
                  activeServices: 2,
                  suspendedServices: 0,
                  unpaidInvoicesCount: 1,
                  unpaidInvoicesTotalInr: 839,
                  openTicketsCount: 2,
                  coinsBalance: 1500,
                },
                services: [],
                invoices: [],
                tickets: [],
                gateways: [],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: false }), { status: 404 }));
      }),
    );

    render(
      <ClientPortalView
        activeNav="My Services"
        assets={[]}
        currentUser={{ email: "ops@sparrowx.net", fullName: "Ops Lead" }}
        incidents={[]}
        onCreateTenant={vi.fn()}
        onDeleteTenant={vi.fn()}
        onGenerateReport={vi.fn()}
        onNavigate={vi.fn()}
        onOpenServiceSdk={vi.fn()}
        onRenameOrUpdateTenant={vi.fn()}
        onSelectTenant={vi.fn()}
        onSignOut={vi.fn()}
        onToggleTenantModule={vi.fn()}
        onUpdateUserProfile={vi.fn()}
        onVerifyTenantSdk={vi.fn()}
        protectedServices={[]}
        reports={[]}
        selectedTenantId={null}
        showToast={showToast}
        tenants={[]}
        vulnerabilities={[]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("prod-bom-vps-01")).toBeTruthy();
    });

    // Degraded-mode banner + KPI strip + due-soon badge + invoice pill
    expect(screen.getByText(/read-only fallback mode/i)).toBeTruthy();
    expect(screen.getByText(/1 due ≤7d/i)).toBeTruthy();
    expect(screen.getByText(/SPX-INV-2026-101: unpaid/i)).toBeTruthy();
    expect(screen.getByText("Pay Invoice")).toBeTruthy();

    // Category filter narrows to Cloud DB only
    fireEvent.click(screen.getByRole("button", { name: /^DB$/i }));
    expect(screen.getByText("core-postgres")).toBeTruthy();
    expect(screen.queryByText("prod-bom-vps-01")).toBeNull();

    // Reset filter and search by endpoint
    fireEvent.click(screen.getByRole("button", { name: /^All$/i }));
    fireEvent.change(screen.getByLabelText("Search services"), {
      target: { value: "103.180.12.44" },
    });
    expect(screen.getByText("prod-bom-vps-01")).toBeTruthy();
    expect(screen.queryByText("core-postgres")).toBeNull();

    // Copy endpoint action fires confirmation toast
    fireEvent.click(screen.getByRole("button", { name: /Copy endpoint for prod-bom-vps-01/i }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Copied prod-bom-vps-01");
    });

    // Open pre-filled Paymenter Support Ticket drawer
    fireEvent.click(screen.getByRole("button", { name: /Open support ticket for prod-bom-vps-01/i }));
    await waitFor(() => {
      expect(screen.getByText("Linked Service ID: SVC-INFRA-1")).toBeTruthy();
    });
  });

  it("never defaults or refills SparrowX Coins to 2,000 from stale localStorage or failed API fallback", async () => {
    window.localStorage.setItem("spx_billing_credits_v1", "2000");
    window.localStorage.setItem("spx_billing_credits_v1_TNT-STALE", "2000");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string | URL) => {
        const s = String(url);
        if (s.includes("/api/client/overview")) {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: false, error: "Temporary outage" }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify([{ balance: 2000 }]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }),
    );

    render(
      <ClientPortalView
        activeNav="My Services"
        assets={[]}
        currentUser={{ email: "new-client@sparrowx.net", fullName: "Fresh Client" }}
        incidents={[]}
        onCreateTenant={vi.fn()}
        onDeleteTenant={vi.fn()}
        onGenerateReport={vi.fn()}
        onNavigate={vi.fn()}
        onOpenServiceSdk={vi.fn()}
        onRenameOrUpdateTenant={vi.fn()}
        onSelectTenant={vi.fn()}
        onSignOut={vi.fn()}
        onToggleTenantModule={vi.fn()}
        onUpdateUserProfile={vi.fn()}
        onVerifyTenantSdk={vi.fn()}
        protectedServices={[]}
        reports={[]}
        selectedTenantId={null}
        showToast={vi.fn()}
        tenants={[]}
        vulnerabilities={[]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/SparrowX Coins: 0/i)).toBeTruthy();
    });
    expect(screen.queryByText(/2,000/)).toBeNull();
    window.localStorage.removeItem("spx_billing_credits_v1");
    window.localStorage.removeItem("spx_billing_credits_v1_TNT-STALE");
  });
});
