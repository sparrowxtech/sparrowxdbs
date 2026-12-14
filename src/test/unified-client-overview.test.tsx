import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ClientPortalView } from "@/components/portals/ClientAndAdminPortals";
import type { UnifiedClientOverview } from "@/lib/server/unified-client-services.server";

describe("Unified Main Client Area cross-service integration", () => {
  afterEach(() => {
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
        ai: "connected",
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
});
