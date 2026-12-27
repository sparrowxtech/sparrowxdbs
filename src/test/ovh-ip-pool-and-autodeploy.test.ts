import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addOvhTunnelIp,
  allocateOvhTunnelIp,
  bulkImportOvhTunnelIps,
  deleteOvhTunnelIp,
  getOvhIpPoolSummary,
  markOvhTunnelIpNatBound,
  parseOvhIpPoolLines,
  releaseOvhTunnelIp,
  resetOvhIpPoolForTests,
} from "@/lib/server/ovh-ip-pool.server";
import {
  clearInfraServerStoreForTests,
  isProxmoxTemplateVm,
  matchTemplateVmidForOs,
  provisionServerFromPaidOrder,
  type ProxmoxTemplateSummary,
} from "@/lib/server/proxmox.server";

describe("OVH Tunnel 1:1 NAT IPAM Pool & Automated Proxmox Provisioning", () => {
  beforeEach(() => {
    resetOvhIpPoolForTests();
    clearInfraServerStoreForTests();
  });

  afterEach(() => {
    resetOvhIpPoolForTests();
    clearInfraServerStoreForTests();
  });

  it("parses bulk OVH Public IPv4 <-> Proxmox Tunnel IP lines and rejects duplicates/invalid IPs", async () => {
    const parsed = parseOvhIpPoolLines(`
      # SG OVH Tunnel IPs
      51.79.10.11=10.10.10.11
      51.79.10.12,10.10.10.12,10.10.10.1,vmbr1,sg-sin
      51.79.10.13:10.10.10.13
      999.1.1.1=10.10.10.99
    `);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({ publicIpv4: "51.79.10.11", tunnelPrivateIp: "10.10.10.11" });
    expect(parsed[1]).toMatchObject({
      publicIpv4: "51.79.10.12",
      tunnelPrivateIp: "10.10.10.12",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
    });

    const bulk = await bulkImportOvhTunnelIps(
      "51.79.10.11=10.10.10.11\n51.79.10.11=10.10.10.19\n51.79.10.12=10.10.10.12",
    );
    expect(bulk.added).toHaveLength(2);
    expect(bulk.skipped).toHaveLength(1);

    const dup = await addOvhTunnelIp({
      publicIpv4: "51.79.10.15",
      tunnelPrivateIp: "10.10.10.12",
    });
    expect(dup.ok).toBe(false);
    expect(dup.error).toMatch(/already mapped/i);
  });

  it("atomically allocates, protects assigned IPs from deletion, and releases back to free pool", async () => {
    await addOvhTunnelIp({
      publicIpv4: "51.79.20.10",
      tunnelPrivateIp: "10.10.10.10",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
    });
    await addOvhTunnelIp({
      publicIpv4: "51.79.20.11",
      tunnelPrivateIp: "10.10.10.11",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "au-syd",
    });

    const first = await allocateOvhTunnelIp({
      serverId: "srv-order1",
      vmid: 201,
      ownerEmail: "buyer@sparrowx.net",
      region: "au-syd",
    });
    expect(first?.publicIpv4).toBe("51.79.20.11");
    expect(first?.tunnelPrivateIp).toBe("10.10.10.11");
    expect(first?.status).toBe("assigned");

    // Cannot delete an assigned IP until released
    const delBlocked = await deleteOvhTunnelIp(first!.id);
    expect(delBlocked.ok).toBe(false);

    // Next allocation for au-syd must NOT fall back to sg-sin (strict regional isolation)
    const crossRegionBlocked = await allocateOvhTunnelIp({
      serverId: "srv-order2",
      vmid: 202,
      ownerEmail: "buyer2@sparrowx.net",
      region: "au-syd",
    });
    expect(crossRegionBlocked).toBeNull();

    // Matching sg-sin allocation claims the Singapore IP
    const second = await allocateOvhTunnelIp({
      serverId: "srv-order2",
      vmid: 202,
      ownerEmail: "buyer2@sparrowx.net",
      region: "sg-sin",
    });
    expect(second?.publicIpv4).toBe("51.79.20.10");

    // Pool exhausted returns null
    const third = await allocateOvhTunnelIp({
      serverId: "srv-order3",
      vmid: 203,
      ownerEmail: "buyer3@sparrowx.net",
    });
    expect(third).toBeNull();

    // Releasing frees the IP for reuse or deletion
    const released = await releaseOvhTunnelIp(first!.id);
    expect(released?.status).toBe("free");
    expect(released?.assignedVmid).toBeUndefined();

    const summary = await getOvhIpPoolSummary();
    expect(summary.total).toBe(2);
    expect(summary.free).toBe(1);
    expect(summary.assigned).toBe(1);
    expect(summary.byRegion["au-syd"]?.free).toBe(1);
    expect(summary.byRegion["sg-sin"]?.assigned).toBe(1);

    const delOk = await deleteOvhTunnelIp(first!.id);
    expect(delOk.ok).toBe(true);
  });

  it("applies Mumbai India (in-mum / in-bom) defaults (vmbr2 / 10.10.20.1) and isolates SG vs IN pools", async () => {
    const addedIn = await addOvhTunnelIp({
      publicIpv4: "148.113.10.10",
      tunnelPrivateIp: "10.10.20.10",
      region: "in-bom",
    });
    expect(addedIn.ok).toBe(true);
    expect(addedIn.entry?.region).toBe("in-mum");
    expect(addedIn.entry?.bridge).toBe("vmbr2");
    expect(addedIn.entry?.gateway).toBe("10.10.20.1");

    // Singapore request must NOT take the India IP
    const sgAttempt = await allocateOvhTunnelIp({
      serverId: "srv-sg-only",
      vmid: 301,
      region: "sg-sin",
    });
    expect(sgAttempt).toBeNull();

    // India request (via either alias in-bom or in-mum) gets the India IP
    const inAttempt = await allocateOvhTunnelIp({
      serverId: "srv-in-only",
      vmid: 302,
      region: "in-mum",
    });
    expect(inAttempt?.publicIpv4).toBe("148.113.10.10");
    expect(inAttempt?.bridge).toBe("vmbr2");
    expect(inAttempt?.gateway).toBe("10.10.20.1");
  });

  it("identifies Proxmox templates and maps user-chosen OS images to exact spa template VMIDs (9001-9005)", () => {
    const spaTemplates: ProxmoxTemplateSummary[] = [
      { vmid: 9001, name: "tpl-ubuntu-2404", osKey: "ubuntu-24-04" },
      { vmid: 9002, name: "tpl-ubuntu-2204", osKey: "ubuntu-22-04" },
      { vmid: 9003, name: "tpl-debian-12", osKey: "debian-12" },
      { vmid: 9004, name: "tpl-almalinux-9", osKey: "almalinux-9" },
      { vmid: 9005, name: "tpl-rockylinux-9", osKey: "rocky-9" },
    ];

    expect(isProxmoxTemplateVm({ vmid: 9003, name: "tpl-debian-12", template: 1 })).toBe(true);
    expect(isProxmoxTemplateVm({ vmid: 201, name: "prod-api-01", template: 0 })).toBe(false);

    expect(matchTemplateVmidForOs(spaTemplates, "ubuntu-24-04", "Ubuntu 24.04 LTS")).toBe(9001);
    expect(matchTemplateVmidForOs(spaTemplates, "ubuntu-22-04", "Ubuntu 22.04 LTS")).toBe(9002);
    expect(matchTemplateVmidForOs(spaTemplates, "debian-12", "Debian 12 Bookworm")).toBe(9003);
    expect(matchTemplateVmidForOs(spaTemplates, "almalinux-9", "AlmaLinux 9.4 Enterprise")).toBe(9004);
    expect(matchTemplateVmidForOs(spaTemplates, "rocky-9", "Rocky Linux 9 Enterprise")).toBe(9005);
    expect(matchTemplateVmidForOs(spaTemplates, "debian-11", "Debian 11 Bullseye")).toBeNull();
    expect(matchTemplateVmidForOs(spaTemplates, "docker-ubuntu", "Docker on Ubuntu")).toBeNull();
    expect(matchTemplateVmidForOs(spaTemplates, "unknown-image", "Unknown image")).toBeNull();
  });

  it("derives authoritative plan CPU/RAM/NVMe specs when provisioning a paid order", () => {
    const prevUrl = process.env.PROXMOX_API_URL;
    const prevToken = process.env.PROXMOX_TOKEN_ID;
    const prevSecret = process.env.PROXMOX_TOKEN_SECRET;
    try {
      delete process.env.PROXMOX_API_URL;
      delete process.env.PROXMOX_TOKEN_ID;
      delete process.env.PROXMOX_TOKEN_SECRET;

      const server = provisionServerFromPaidOrder({
        orderId: "SPXTESTAUTO1",
        ownerEmail: "customer@sparrowx.net",
        planId: "xeon-vps-2",
        planName: "Xeon Gold-2",
        category: "vps",
        hostname: "app-sg-01.sparrowx.net",
        region: "sg-sin",
        os: "Debian 12 Bookworm",
        osId: "debian-12",
        sshPublicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey user@host",
        monthlyPriceInr: 1399,
      });

      expect(server.ownerEmail).toBe("customer@sparrowx.net");
      expect(server.osId).toBe("debian-12");
      expect(server.sshKeys).toHaveLength(1);
      expect(server.cpuCores).toBe(4);
      expect(server.ramTotalGb).toBe(8);
      expect(server.diskTotalGb).toBe(80);
      expect(server.bandwidthQuotaTb).toBe(2);
    } finally {
      if (prevUrl !== undefined) process.env.PROXMOX_API_URL = prevUrl;
      if (prevToken !== undefined) process.env.PROXMOX_TOKEN_ID = prevToken;
      if (prevSecret !== undefined) process.env.PROXMOX_TOKEN_SECRET = prevSecret;
    }
  });

  it("auto-allocates sequential 10.10.20.x tunnel IPs for in-mum and marks NAT bound", async () => {
    const first = await addOvhTunnelIp({
      publicIpv4: "148.113.50.10",
      region: "in-mum",
    });
    expect(first.ok).toBe(true);
    expect(first.entry?.tunnelPrivateIp).toBe("10.10.20.10");
    expect(first.entry?.bridge).toBe("vmbr2");
    expect(first.entry?.gateway).toBe("10.10.20.1");

    const second = await addOvhTunnelIp({
      publicIpv4: "148.113.50.11",
      region: "in-mum",
    });
    expect(second.ok).toBe(true);
    expect(second.entry?.tunnelPrivateIp).toBe("10.10.20.11");

    const marked = await markOvhTunnelIpNatBound("148.113.50.10");
    expect(marked?.natBound).toBe(true);
    expect(marked?.natBoundAt).toBeTruthy();

    const summary = await getOvhIpPoolSummary();
    expect(summary.natReady).toBe(1);
    expect(summary.byRegion["in-mum"]?.natReady).toBe(1);
  });

  it("POST /api/infra/ip-pool handles sync_ovh cleanly when unconfigured and mark_nat_bound for remote gateways", async () => {
    const prevKey = process.env.SPARROWX_ADMIN_API_KEY;
    const prevAk = process.env.OVH_APP_KEY;
    const prevAs = process.env.OVH_APP_SECRET;
    const prevCk = process.env.OVH_CONSUMER_KEY;
    process.env.SPARROWX_ADMIN_API_KEY = "test-admin-key-ip-pool";
    delete process.env.OVH_APP_KEY;
    delete process.env.OVH_APP_SECRET;
    delete process.env.OVH_CONSUMER_KEY;

    try {
      await addOvhTunnelIp({
        publicIpv4: "148.113.50.25",
        region: "in-mum",
      });

      const { Route } = await import("@/routes/api/infra/ip-pool");
      const handlers = Route.options.server?.handlers as {
        POST: (ctx: { request: Request }) => Promise<Response>;
      };

      const syncRes = await handlers.POST({
        request: new Request("https://infra.sparrowx.net/api/infra/ip-pool", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-sparrowx-admin-key": "test-admin-key-ip-pool",
          },
          body: JSON.stringify({ action: "sync_ovh", region: "in-mum" }),
        }),
      });
      const syncData = (await syncRes.json()) as {
        ok: boolean;
        configured: boolean;
        error?: string;
      };
      expect(syncRes.status).toBe(400);
      expect(syncData.ok).toBe(false);
      expect(syncData.configured).toBe(false);
      expect(syncData.error).toMatch(/OVH_APP_KEY/i);

      const natRes = await handlers.POST({
        request: new Request("https://infra.sparrowx.net/api/infra/ip-pool", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-sparrowx-admin-key": "test-admin-key-ip-pool",
          },
          body: JSON.stringify({ action: "mark_nat_bound", publicIpv4: "148.113.50.25" }),
        }),
      });
      const natData = (await natRes.json()) as {
        ok: boolean;
        natReady: number;
        entry?: { natBound?: boolean };
      };
      expect(natRes.status).toBe(200);
      expect(natData.ok).toBe(true);
      expect(natData.entry?.natBound).toBe(true);
      expect(natData.natReady).toBe(1);
    } finally {
      if (prevKey !== undefined) process.env.SPARROWX_ADMIN_API_KEY = prevKey;
      else delete process.env.SPARROWX_ADMIN_API_KEY;
      if (prevAk !== undefined) process.env.OVH_APP_KEY = prevAk;
      else delete process.env.OVH_APP_KEY;
      if (prevAs !== undefined) process.env.OVH_APP_SECRET = prevAs;
      else delete process.env.OVH_APP_SECRET;
      if (prevCk !== undefined) process.env.OVH_CONSUMER_KEY = prevCk;
      else delete process.env.OVH_CONSUMER_KEY;
    }
  });
});
