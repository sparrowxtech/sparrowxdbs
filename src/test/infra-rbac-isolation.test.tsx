import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isProxmoxTemplateVm } from "@/services/infra/server/proxmox.server";
import { getSystemConfigStatus } from "@/services/platform/server/system-config-status.server";
import { resetSystemConfigStatusCache } from "@/components/ui/NotConfiguredNotice";
import { SparrowxInfraDashboard } from "@/services/infra/components/SparrowxInfraDashboard";
import { OvhIpPoolManager } from "@/services/infra/components/OvhIpPoolManager";
import { invalidateEntitlementsCache } from "@/services/support/components/ServiceDemoGate";

describe("Infra Dashboard RBAC, Tenant Isolation & Template Filtering", () => {
  afterEach(() => {
    cleanup();
    resetSystemConfigStatusCache();
    invalidateEntitlementsCache();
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
        if (url.includes("/api/client/entitlements")) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              isAdmin: true,
              email: "atchukriz@gmail.com",
              services: { infra: { active: true } },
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
        if (url.includes("/api/client/entitlements")) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              isAdmin: true,
              email: "atchukriz@gmail.com",
              services: { infra: { active: true } },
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

  it("never exposes OVH branding on infra.sparrowx.net and sanitizes legacy persisted server text to SparrowX Cloud", async () => {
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
                id: "admin-1",
                email: "atchukriz@gmail.com",
                fullName: "Admin",
                role: "admin",
                tenantId: null,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/api/client/entitlements")) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              isAdmin: true,
              email: "atchukriz@gmail.com",
              services: { infra: { active: true } },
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
              ownedCount: 1,
              fleetCount: 1,
              proxmox: {
                configured: true,
                mode: "live",
                url: "https://10.99.0.2:8006",
                node: "spa",
                tokenIdMasked: "dashbo***bapp",
                nodeOnline: true,
              },
              servers: [
                {
                  id: "srv-legacy-1",
                  vmid: 401,
                  node: "spa",
                  name: "Xeon Gold-1",
                  hostname: "xeon-vps-1.sparrowx.local",
                  category: "vps",
                  planId: "xeon-vps-1",
                  planName: "Xeon Gold-1",
                  region: "sg-sin",
                  os: "Ubuntu 24.04 LTS",
                  status: "provisioning",
                  provisioningState: "awaiting_ip",
                  provisioningMessage:
                    "No free OVH Tunnel IPv4 pair in IP Pool. Add an IP mapping in Infra Setup to deploy automatically.",
                  ipv4: "Allocating OVH IP...",
                  extraIpv4s: [],
                  ipv6: "—",
                  rdns: "xeon-vps-1.sparrowx.local",
                  sshUser: "root",
                  sshPort: 22,
                  sshKeys: [],
                  wireguardEnabled: true,
                  wireguardIp: "Allocating vmbr1...",
                  ddosMode: "XDP/eBPF Always-On",
                  monthlyPriceInr: 699,
                  nextDueDate: "15 Jan 2027",
                  cpuCores: 2,
                  cpuUsagePct: 0,
                  ramUsedGb: 0,
                  ramTotalGb: 4,
                  diskUsedGb: 0,
                  diskTotalGb: 40,
                  bandwidthUsedTb: 0,
                  bandwidthQuotaTb: 1,
                  uptimeSeconds: 0,
                  proxmoxBacked: true,
                  snapshots: [],
                  ownerEmail: "atchukriz@gmail.com",
                  createdAt: "2026-12-14T00:00:00Z",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/api/infra/ip-pool")) {
          return new Response(
            JSON.stringify({
              ok: true,
              total: 0,
              free: 0,
              assigned: 0,
              reserved: 0,
              entries: [],
              templates: [],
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

    const dash = render(<SparrowxInfraDashboard />);
    await waitFor(() => {
      expect(screen.getByText(/Waiting for SparrowX Cloud IPv4 Allocation/i)).toBeDefined();
    });

    expect(dash.container.textContent).not.toMatch(/\bovh\b/i);
    expect(screen.getByText("Allocating IP...")).toBeDefined();

    const pool = render(<OvhIpPoolManager initialTemplates={[]} />);
    await waitFor(() => {
      expect(screen.getByText(/SparrowX Cloud IP Pool & Auto-Deploy Templates/i)).toBeDefined();
    });

    expect(pool.container.textContent).not.toMatch(/\bovh\b/i);
    expect(screen.getByText("Public IPv4")).toBeDefined();
  });

  it("renders clean high-performance server installation progress + security tips for clients without internal backend/tunnel terms", async () => {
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
                id: "client-99",
                email: "customer@example.com",
                fullName: "Customer User",
                role: "client",
                tenantId: "t-99",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/api/client/entitlements")) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              isAdmin: false,
              email: "customer@example.com",
              services: { infra: { active: true } },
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
              ownedCount: 1,
              fleetCount: 1,
              proxmox: {
                configured: true,
                mode: "live",
                url: "",
                node: "",
                tokenIdMasked: "",
              },
              servers: [
                {
                  id: "srv-client-install-1",
                  vmid: 105,
                  node: "sg-sin",
                  name: "Xeon Gold-1",
                  hostname: "app.customer.io",
                  category: "vps",
                  planId: "xeon-vps-1",
                  planName: "Xeon Gold-1",
                  region: "sg-sin",
                  os: "Ubuntu 24.04 LTS",
                  status: "provisioning",
                  provisioningState: "cloning",
                  provisioningProgressPct: 48,
                  provisioningMessage:
                    "Installing Ubuntu 24.04 LTS on your high-performance server (50%)...",
                  provisioningLogs: [
                    {
                      ts: "2026-12-15T05:00:00Z",
                      stage: "allocate",
                      message: "Assigned dedicated Public IPv4 51.79.190.179 & activated L3/L4 DDoS shield",
                    },
                    {
                      ts: "2026-12-15T05:00:05Z",
                      stage: "clone",
                      message: "Installing Ubuntu 24.04 LTS system image (50% complete)",
                    },
                  ],
                  ipv4: "51.79.190.179",
                  extraIpv4s: [],
                  ipv6: "—",
                  rdns: "app.customer.io",
                  sshUser: "root",
                  sshPort: 22,
                  sshKeys: [],
                  wireguardEnabled: true,
                  wireguardIp: "Private VLAN",
                  ddosMode: "XDP/eBPF Always-On",
                  monthlyPriceInr: 699,
                  nextDueDate: "15 Jan 2027",
                  cpuCores: 2,
                  cpuUsagePct: 0,
                  ramUsedGb: 0,
                  ramTotalGb: 4,
                  diskUsedGb: 0,
                  diskTotalGb: 40,
                  bandwidthUsedTb: 0,
                  bandwidthQuotaTb: 1,
                  uptimeSeconds: 0,
                  proxmoxBacked: true,
                  snapshots: [],
                  ownerEmail: "customer@example.com",
                },
              ],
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

    const dash = render(<SparrowxInfraDashboard />);
    await waitFor(() => {
      expect(screen.getByText(/Installing Your High Performance Server/i)).toBeDefined();
    });

    expect(screen.getByText(/Quick Security Tips While Your Server Installs/i)).toBeDefined();
    expect(screen.getByText(/Ed25519/i)).toBeDefined();
    expect(screen.getByText(/ufw allow 22,80,443\/tcp/i)).toBeDefined();
    expect(dash.container.textContent).not.toMatch(
      /\b(cloning|proxmox|wireguard|vmbr1|tunnel|qemu|local-lvm|ovh)\b/i,
    );
    expect(dash.container.textContent).not.toContain("10.10.10.");
  });
});
