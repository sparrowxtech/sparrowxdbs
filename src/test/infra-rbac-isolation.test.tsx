import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isProxmoxTemplateVm } from "@/lib/server/proxmox.server";
import { getSystemConfigStatus } from "@/lib/server/system-config-status.server";
import { resetSystemConfigStatusCache } from "@/components/ui/NotConfiguredNotice";
import { SparrowxInfraDashboard } from "@/components/SparrowxInfraDashboard";

describe("Infra Dashboard RBAC, Tenant Isolation & Template Filtering", () => {
  afterEach(() => {
    cleanup();
    resetSystemConfigStatusCache();
    vi.restoreAllMocks();
  });

  it("filters out Proxmox VM templates such as tpl-debian-12 and template=1 from active servers", () => {
    expect(isProxmoxTemplateVm({ vmid: 9003, name: "tpl-debian-12", template: 1 })).toBe(true);
    expect(isProxmoxTemplateVm({ vmid: 9003, name: "tpl-debian-12" })).toBe(true);
    expect(isProxmoxTemplateVm({ vmid: 9000, name: "ubuntu-base" }, 9000)).toBe(true);
    expect(isProxmoxTemplateVm({ vmid: 105, name: "template-rocky", template: "1" })).toBe(true);
    expect(isProxmoxTemplateVm({ vmid: 104, name: "client-vps-01", template: 0 })).toBe(false);
    expect(isProxmoxTemplateVm({ vmid: 201, name: "prod-api-sg" })).toBe(false);
  });

  it("redacts backend .env variable names and internal paths from config-status for non-admin callers", () => {
    const clientPayload = getSystemConfigStatus({ isAdmin: false });
    expect(clientPayload.isAdmin).toBe(false);
    for (const item of clientPayload.list) {
      expect(item.envVars).toEqual([]);
      expect(item.configureHint).not.toMatch(/PROXMOX_|SPARROWX_UPI|\/etc\/sparrowx/i);
    }

    const adminPayload = getSystemConfigStatus({ isAdmin: true });
    expect(adminPayload.isAdmin).toBe(true);
    expect(adminPayload.integrations.proxmox.envVars.length).toBeGreaterThan(0);
  });

  it("hides Infra Setup tab, node badge, and All Fleet toggle for normal client accounts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/auth/master-sso")) {
          return new Response(
            JSON.stringify({
              ok: true,
              authenticated: true,
              user: {
                id: "usr-client",
                email: "customer@example.com",
                fullName: "Normal Customer",
                role: "client",
                tenantId: "tnt-1",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/api/infra/servers")) {
          return new Response(
            JSON.stringify({
              ok: true,
              viewerRole: "client",
              scope: "mine",
              ownedCount: 0,
              fleetCount: 0,
              proxmox: { configured: true, mode: "live", url: "", node: "", tokenIdMasked: "" },
              servers: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/api/system/config-status")) {
          return new Response(
            JSON.stringify(getSystemConfigStatus({ isAdmin: false })),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true, orders: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    render(<SparrowxInfraDashboard />);

    await waitFor(() => {
      expect(screen.getByText("customer@example.com")).toBeDefined();
    });

    expect(screen.getByText("Client")).toBeDefined();
    expect(screen.queryByText(/Infra Setup \(Admin\)|SparrowX Infra Setup/i)).toBeNull();
    expect(screen.queryByText(/All Fleet/i)).toBeNull();
    expect(screen.queryByText(/Admin Node Live/i)).toBeNull();
    expect(screen.queryByText(/PROXMOX_API_URL/i)).toBeNull();
  });

  it("clearly marks Admin accounts and shows Admin Fleet toggle + Infra Setup (Admin) tab", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/auth/master-sso")) {
          return new Response(
            JSON.stringify({
              ok: true,
              authenticated: true,
              user: {
                id: "usr-admin",
                email: "atchukriz@gmail.com",
                fullName: "Atchu Kriz",
                role: "admin",
                tenantId: null,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/api/infra/servers")) {
          return new Response(
            JSON.stringify({
              ok: true,
              viewerRole: "admin",
              scope: "mine",
              ownedCount: 0,
              fleetCount: 4,
              proxmox: {
                configured: true,
                mode: "live",
                url: "https://pve.local:8006",
                node: "spa",
                tokenIdMasked: "dashbo***bapp",
                nodeOnline: true,
              },
              servers: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/api/system/config-status")) {
          return new Response(
            JSON.stringify(getSystemConfigStatus({ isAdmin: true })),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true, orders: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    render(<SparrowxInfraDashboard />);

    await waitFor(() => {
      expect(screen.getByText("atchukriz@gmail.com")).toBeDefined();
    });

    expect(screen.getByText("Admin")).toBeDefined();
    expect(screen.getByText(/All Fleet \(4\)/i)).toBeDefined();
    expect(screen.getByText(/Infra Setup \(Admin\)/i)).toBeDefined();
    expect(screen.getByText(/Admin Node Live \(spa\)/i)).toBeDefined();
  });
});
