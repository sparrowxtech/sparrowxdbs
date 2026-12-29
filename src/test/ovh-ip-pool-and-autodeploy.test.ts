import http from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addOvhTunnelIp,
  allocateOvhTunnelIp,
  bulkImportOvhTunnelIps,
  deleteOvhTunnelIp,
  detectInfraRegionByIpGeo,
  getOvhIpPoolSummary,
  mapCountryToInfraRegion,
  mapOvhDatacenterToInfraRegion,
  markOvhTunnelIpNatBound,
  parseOvhIpPoolLines,
  reconcilePoolRegionsByGeo,
  releaseOvhTunnelIp,
  resetOvhIpPoolForTests,
  syncOvhApiAdditionalIps,
} from "@/services/infra/server/ovh-ip-pool.server";
import {
  clearInfraServerStoreForTests,
  getManagedInfraServerById,
  isProxmoxTemplateVm,
  listManagedInfraServers,
  matchTemplateVmidForOs,
  provisionServerFromPaidOrder,
  rewriteNet0Bridge,
  swapServerIp,
  type ProxmoxTemplateSummary,
} from "@/services/infra/server/proxmox.server";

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

  it("rewriteNet0Bridge preserves existing MAC address and NIC options while swapping bridge", () => {
    expect(
      rewriteNet0Bridge("virtio=BC:24:11:AA:BB:CC,bridge=vmbr1,firewall=1", "vmbr2"),
    ).toBe("virtio=BC:24:11:AA:BB:CC,bridge=vmbr2,firewall=1");
    expect(rewriteNet0Bridge("virtio=BC:24:11:AA:BB:CC,firewall=1", "vmbr2")).toBe(
      "virtio=BC:24:11:AA:BB:CC,firewall=1,bridge=vmbr2",
    );
    expect(rewriteNet0Bridge(undefined, "vmbr2")).toBe("virtio,bridge=vmbr2,firewall=1");
  });

  it("swaps an active SG VM to an Indian IP (hot guest-agent apply), preserves MAC, and releases old IP to pool", async () => {
    const prevEnv = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      SPARROWX_ADMIN_API_KEY: process.env.SPARROWX_ADMIN_API_KEY,
    };
    let failConfigPut = false;
    const putBodies: Array<{ url: string; body: string }> = [];
    let cloudinitCalls = 0;
    let agentExecBody = "";

    const server = http.createServer((req, res) => {
      const url = req.url || "/";
      const method = (req.method || "GET").toUpperCase();
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on("end", () => {
        const bodyStr = Buffer.concat(chunks).toString("utf8");
        res.setHeader("Content-Type", "application/json");
        if (url.endsWith("/nodes") && method === "GET") {
          res.end(JSON.stringify({ data: [{ node: "spa", status: "online", uptime: 999 }] }));
          return;
        }
        if (url.includes("/qemu/201/config") && method === "GET") {
          res.end(
            JSON.stringify({
              data: {
                net0: "virtio=BC:24:11:DE:AD:01,bridge=vmbr1,firewall=1",
                ipconfig0: "ip=10.10.10.10/24,gw=10.10.10.1",
              },
            }),
          );
          return;
        }
        if (url.includes("/qemu/201/config") && method === "PUT") {
          putBodies.push({ url, body: bodyStr });
          if (failConfigPut) {
            res.statusCode = 500;
            res.end(JSON.stringify({ message: "Simulated Proxmox config failure" }));
            return;
          }
          res.end(JSON.stringify({ data: null }));
          return;
        }
        if (url.includes("/qemu/201/cloudinit") && method === "PUT") {
          cloudinitCalls += 1;
          res.end(JSON.stringify({ data: null }));
          return;
        }
        if (url.includes("/qemu/201/status/current") && method === "GET") {
          res.end(JSON.stringify({ data: { status: "running", uptime: 1200, cpus: 2, mem: 1024 } }));
          return;
        }
        if (url.includes("/qemu/201/agent/ping") && method === "POST") {
          res.end(JSON.stringify({ data: { result: {} } }));
          return;
        }
        if (url.includes("/qemu/201/agent/exec") && !url.includes("exec-status") && method === "POST") {
          agentExecBody = bodyStr;
          res.end(JSON.stringify({ data: { pid: 777 } }));
          return;
        }
        if (url.includes("/qemu/201/agent/exec-status") && method === "GET") {
          res.end(JSON.stringify({ data: { exited: 1, exitcode: 0, "out-data": "OK: eth0 configured" } }));
          return;
        }
        if (url.includes("/qemu") && method === "GET") {
          res.end(
            JSON.stringify({
              data: [{ vmid: 201, name: "swap-node-01", status: "running", cpus: 2, maxmem: 4 * 1024 ** 3, maxdisk: 40 * 1024 ** 3, uptime: 1200 }],
            }),
          );
          return;
        }
        res.end(JSON.stringify({ data: null }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };

    try {
      process.env.PROXMOX_API_URL = `http://127.0.0.1:${addr.port}`;
      process.env.PROXMOX_TOKEN_ID = "root@pam!test";
      process.env.PROXMOX_TOKEN_SECRET = "secret-test";
      process.env.PROXMOX_NODE = "spa";
      process.env.SPARROWX_ADMIN_API_KEY = "test-swap-admin-key";

      const sgAdd = await addOvhTunnelIp({
        publicIpv4: "51.79.10.10",
        tunnelPrivateIp: "10.10.10.10",
        region: "sg-sin",
      });
      const inAdd = await addOvhTunnelIp({
        publicIpv4: "148.113.43.100",
        region: "in-mum",
      });
      const inAdd2 = await addOvhTunnelIp({
        publicIpv4: "148.113.43.101",
        region: "in-mum",
      });
      expect(sgAdd.ok && inAdd.ok && inAdd2.ok).toBe(true);

      // Hydrate VMID 201 into serverStore, then assign Singapore IP and refresh
      await listManagedInfraServers({ suppressQueueDrain: true });
      await allocateOvhTunnelIp({
        serverId: "pve-spa-201",
        vmid: 201,
        ownerEmail: "client@sparrowx.net",
        region: "sg-sin",
      });
      await listManagedInfraServers({ suppressQueueDrain: true });
      const initialSrv = await getManagedInfraServerById("pve-spa-201");
      expect(initialSrv?.ipv4).toBe("51.79.10.10");

      // 1. Rollback guarantee when Proxmox PUT /config fails
      failConfigPut = true;
      const failRes = await swapServerIp({
        serverId: "pve-spa-201",
        targetIpId: inAdd.entry!.id,
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.statusCode).toBe(502);
      const afterFailPool = await getOvhIpPoolSummary();
      expect(afterFailPool.entries.find((e) => e.publicIpv4 === "148.113.43.100")?.status).toBe("free");
      expect(afterFailPool.entries.find((e) => e.publicIpv4 === "51.79.10.10")?.status).toBe("assigned");

      // 2. Successful hot swap SG -> IN
      failConfigPut = false;
      putBodies.length = 0;
      const swapRes = await swapServerIp({
        serverId: "pve-spa-201",
        targetIpId: inAdd.entry!.id,
      });
      expect(swapRes.ok).toBe(true);
      expect(swapRes.previousIp).toBe("51.79.10.10");
      expect(swapRes.newIp).toBe("148.113.43.100");
      expect(swapRes.newRegion).toBe("in-mum");
      expect(swapRes.releasedOldIp).toBe(true);
      expect(swapRes.applyMethod).toBe("guest_agent_hot");
      expect(cloudinitCalls).toBeGreaterThanOrEqual(1);
      const putParams = new URLSearchParams(putBodies[0]?.body || "");
      expect(putParams.get("net0")).toBe("virtio=BC:24:11:DE:AD:01,bridge=vmbr2,firewall=1");
      expect(putParams.get("ipconfig0")).toBe("ip=10.10.20.10/24,gw=10.10.20.1");
      expect(agentExecBody).toContain("10.10.20.10");

      const afterSwapPool = await getOvhIpPoolSummary();
      expect(afterSwapPool.entries.find((e) => e.publicIpv4 === "51.79.10.10")?.status).toBe("free");
      expect(afterSwapPool.entries.find((e) => e.publicIpv4 === "148.113.43.100")?.status).toBe("assigned");
      const swappedSrv = await getManagedInfraServerById("pve-spa-201");
      expect(swappedSrv?.ipv4).toBe("148.113.43.100");
      expect(swappedSrv?.region).toBe("in-mum");

      // 3. API route swap_ip end-to-end
      const { Route } = await import("@/routes/api/infra/ip-pool");
      const handlers = Route.options.server?.handlers as {
        POST: (ctx: { request: Request }) => Promise<Response>;
      };
      const apiRes = await handlers.POST({
        request: new Request("https://infra.sparrowx.net/api/infra/ip-pool", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-sparrowx-admin-key": "test-swap-admin-key",
          },
          body: JSON.stringify({
            action: "swap_ip",
            serverId: "pve-spa-201",
            targetIpId: inAdd2.entry!.id,
          }),
        }),
      });
      const apiJson = (await apiRes.json()) as {
        ok: boolean;
        previousIp?: string;
        newIp?: string;
        releasedOldIp?: boolean;
      };
      expect(apiRes.status).toBe(200);
      expect(apiJson.ok).toBe(true);
      expect(apiJson.previousIp).toBe("148.113.43.100");
      expect(apiJson.newIp).toBe("148.113.43.101");
      expect(apiJson.releasedOldIp).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevEnv.PROXMOX_API_URL !== undefined) process.env.PROXMOX_API_URL = prevEnv.PROXMOX_API_URL;
      else delete process.env.PROXMOX_API_URL;
      if (prevEnv.PROXMOX_TOKEN_ID !== undefined) process.env.PROXMOX_TOKEN_ID = prevEnv.PROXMOX_TOKEN_ID;
      else delete process.env.PROXMOX_TOKEN_ID;
      if (prevEnv.PROXMOX_TOKEN_SECRET !== undefined) process.env.PROXMOX_TOKEN_SECRET = prevEnv.PROXMOX_TOKEN_SECRET;
      else delete process.env.PROXMOX_TOKEN_SECRET;
      if (prevEnv.PROXMOX_NODE !== undefined) process.env.PROXMOX_NODE = prevEnv.PROXMOX_NODE;
      else delete process.env.PROXMOX_NODE;
      if (prevEnv.SPARROWX_ADMIN_API_KEY !== undefined) process.env.SPARROWX_ADMIN_API_KEY = prevEnv.SPARROWX_ADMIN_API_KEY;
      else delete process.env.SPARROWX_ADMIN_API_KEY;
    }
  });

  it("auto-detects IP geolocation region with fallback and supports smart CIDR + force upsert preserving natBound", async () => {
    expect(mapCountryToInfraRegion("IN")).toBe("in-mum");
    expect(mapCountryToInfraRegion("SG")).toBe("sg-sin");
    expect(mapCountryToInfraRegion("AU")).toBe("au-syd");
    expect(mapCountryToInfraRegion("DE")).toBe("eu-fra");
    expect(mapCountryToInfraRegion("US")).toBe("us-east");

    // Primary ip-api.com response
    const primaryFetch = (async () =>
      new Response(
        JSON.stringify({
          status: "success",
          country: "India",
          countryCode: "IN",
          city: "Mumbai",
          isp: "OVH SAS",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const geoIn = await detectInfraRegionByIpGeo("148.113.15.28", { fetchImpl: primaryFetch });
    expect(geoIn.ok).toBe(true);
    expect(geoIn.region).toBe("in-mum");
    expect(geoIn.countryCode).toBe("IN");
    expect(geoIn.city).toBe("Mumbai");
    expect(geoIn.source).toBe("ip-api");

    // Fallback ipwho.is when primary fails
    const fallbackFetch = (async (url: string | URL | Request) => {
      if (String(url).includes("ip-api.com")) {
        throw new Error("timeout");
      }
      return new Response(
        JSON.stringify({
          success: true,
          country: "Singapore",
          country_code: "SG",
          city: "Singapore",
          connection: { isp: "OVHcloud" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const geoSg = await detectInfraRegionByIpGeo("51.79.190.179", { fetchImpl: fallbackFetch });
    expect(geoSg.ok).toBe(true);
    expect(geoSg.region).toBe("sg-sin");
    expect(geoSg.source).toBe("ipwho");

    // Smart CIDR sanitization: host IP accidentally placed in gateway field
    const smartAdd = await addOvhTunnelIp({
      publicIpv4: "148.113.15.28/32",
      gateway: "10.10.10.11/24",
      bridge: "vmbr1",
      region: "auto",
      fetchImpl: fallbackFetch,
    });
    expect(smartAdd.ok).toBe(true);
    expect(smartAdd.entry?.publicIpv4).toBe("148.113.15.28");
    expect(smartAdd.entry?.tunnelPrivateIp).toBe("10.10.10.11");
    expect(smartAdd.entry?.gateway).toBe("10.10.10.1");
    expect(smartAdd.entry?.cidrPrefix).toBe(24);
    expect(smartAdd.entry?.region).toBe("sg-sin");

    await markOvhTunnelIpNatBound("148.113.15.28");

    // Default non-force re-add still rejects duplicate
    const dupReject = await addOvhTunnelIp({
      publicIpv4: "148.113.15.28",
      region: "in-mum",
    });
    expect(dupReject.ok).toBe(false);

    // Admin force re-add adapts region while preserving natBound, tunnelPrivateIp, and bridge
    const forceUpdate = await addOvhTunnelIp({
      publicIpv4: "148.113.15.28",
      region: "in-mum",
      force: true,
    });
    expect(forceUpdate.ok).toBe(true);
    expect(forceUpdate.updated).toBe(true);
    expect(forceUpdate.entry?.region).toBe("in-mum");
    expect(forceUpdate.entry?.tunnelPrivateIp).toBe("10.10.10.11");
    expect(forceUpdate.entry?.bridge).toBe("vmbr1");
    expect(forceUpdate.entry?.natBound).toBe(true);
  });

  it("syncOvhApiAdditionalIps adapts discovered and existing free IP regions via GeoIP", async () => {
    const prevEnv = {
      OVH_APP_KEY: process.env.OVH_APP_KEY,
      OVH_APP_SECRET: process.env.OVH_APP_SECRET,
      OVH_CONSUMER_KEY: process.env.OVH_CONSUMER_KEY,
      OVH_ENDPOINT: process.env.OVH_ENDPOINT,
    };
    process.env.OVH_APP_KEY = "ak-test";
    process.env.OVH_APP_SECRET = "as-test";
    process.env.OVH_CONSUMER_KEY = "ck-test";
    process.env.OVH_ENDPOINT = "ca";

    try {
      await addOvhTunnelIp({
        publicIpv4: "148.113.15.28",
        tunnelPrivateIp: "10.10.10.11",
        gateway: "10.10.10.1",
        bridge: "vmbr1",
        region: "sg-sin",
      });

      const mockFetch = (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith("/auth/time")) {
          return new Response(JSON.stringify(Math.floor(Date.now() / 1000)), { status: 200 });
        }
        if (u.endsWith("/ip")) {
          return new Response(JSON.stringify(["148.113.15.28/32", "148.113.43.99/32"]), {
            status: 200,
          });
        }
        if (u.endsWith("/vps") || u.endsWith("/dedicated/server")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("148.113.15.28")) {
          return new Response(
            JSON.stringify({ status: "success", countryCode: "IN", country: "India", city: "Mumbai" }),
            { status: 200 },
          );
        }
        if (u.includes("148.113.43.99")) {
          return new Response(
            JSON.stringify({ status: "success", countryCode: "SG", country: "Singapore", city: "Singapore" }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      }) as unknown as typeof fetch;

      const res = await syncOvhApiAdditionalIps({
        region: "auto",
        adaptRegionByGeo: true,
        force: true,
        fetchImpl: mockFetch,
      });
      expect(res.ok).toBe(true);
      expect(res.endpointUsed).toBe("ca");
      expect(res.discoveredCount).toBe(2);
      expect(res.added.map((e) => `${e.publicIpv4}:${e.region}`)).toEqual(["148.113.43.99:sg-sin"]);
      expect(res.updated.map((e) => `${e.publicIpv4}:${e.region}`)).toEqual(["148.113.15.28:in-mum"]);
      expect(res.geoAdaptedCount).toBe(1);

      const summary = await getOvhIpPoolSummary();
      const adapted = summary.entries.find((e) => e.publicIpv4 === "148.113.15.28");
      expect(adapted?.region).toBe("in-mum");
      expect(adapted?.tunnelPrivateIp).toBe("10.10.10.11");
      expect(adapted?.bridge).toBe("vmbr1");
      expect(adapted?.geoCountryCode).toBe("IN");
    } finally {
      if (prevEnv.OVH_APP_KEY !== undefined) process.env.OVH_APP_KEY = prevEnv.OVH_APP_KEY;
      else delete process.env.OVH_APP_KEY;
      if (prevEnv.OVH_APP_SECRET !== undefined) process.env.OVH_APP_SECRET = prevEnv.OVH_APP_SECRET;
      else delete process.env.OVH_APP_SECRET;
      if (prevEnv.OVH_CONSUMER_KEY !== undefined) process.env.OVH_CONSUMER_KEY = prevEnv.OVH_CONSUMER_KEY;
      else delete process.env.OVH_CONSUMER_KEY;
      if (prevEnv.OVH_ENDPOINT !== undefined) process.env.OVH_ENDPOINT = prevEnv.OVH_ENDPOINT;
      else delete process.env.OVH_ENDPOINT;
    }
  });

  it("POST /api/infra/ip-pool admin_maintain & retry_queued(force) adopt a free NAT-ready IP for queued in-mum VM", async () => {
    const prevEnv = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      SPARROWX_ADMIN_API_KEY: process.env.SPARROWX_ADMIN_API_KEY,
    };
    const server = http.createServer((req, res) => {
      const url = req.url || "/";
      res.setHeader("Content-Type", "application/json");
      if (url.includes("/cluster/nextid")) {
        res.end(JSON.stringify({ data: "409" }));
        return;
      }
      if (url.includes("/qemu") && !url.includes("/config") && !url.includes("/status")) {
        res.end(JSON.stringify({ data: [{ vmid: 9001, name: "ubuntu-24-04", template: 1, status: "stopped" }] }));
        return;
      }
      if (url.includes("/clone")) {
        res.end(JSON.stringify({ data: "UPID:spa:1:2:3:qmclone:409:root@pam:" }));
        return;
      }
      if (url.includes("/tasks/") && url.includes("/status")) {
        res.end(JSON.stringify({ data: { status: "stopped", exitstatus: "OK" } }));
        return;
      }
      res.end(JSON.stringify({ data: null }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    process.env.PROXMOX_API_URL = `http://127.0.0.1:${port}`;
    process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
    process.env.PROXMOX_TOKEN_SECRET = "secret";
    process.env.PROXMOX_NODE = "spa";
    process.env.SPARROWX_ADMIN_API_KEY = "test-maintain-admin-key";

    try {
      // Only a free sg-sin NAT-ready IP exists while a Core VPS-4 in-mum VM is awaiting IP
      await addOvhTunnelIp({
        publicIpv4: "148.113.15.28",
        tunnelPrivateIp: "10.10.10.11",
        gateway: "10.10.10.1",
        bridge: "vmbr1",
        region: "sg-sin",
      });
      await markOvhTunnelIpNatBound("148.113.15.28");

      const queuedSrv = provisionServerFromPaidOrder({
        orderId: "MUM-FORCE-409",
        planId: "xeon-vps-4",
        planName: "Core VPS-4",
        category: "vps",
        hostname: "xeon-vps-4.sparrowx.local",
        region: "in-mum",
        os: "Ubuntu 24.04 LTS",
        osId: "ubuntu-24-04",
        monthlyPriceInr: 499,
      });

      const { Route } = await import("@/routes/api/infra/ip-pool");
      const handlers = Route.options.server?.handlers as {
        POST: (ctx: { request: Request }) => Promise<Response>;
      };

      const maintainRes = await handlers.POST({
        request: new Request("https://infra.sparrowx.net/api/infra/ip-pool", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-sparrowx-admin-key": "test-maintain-admin-key",
          },
          body: JSON.stringify({ action: "admin_maintain" }),
        }),
      });
      const maintainJson = (await maintainRes.json()) as {
        ok: boolean;
        autoDeployTriggered?: number;
        triggeredServerIds?: string[];
        actions?: string[];
      };
      expect(maintainRes.status).toBe(200);
      expect(maintainJson.ok).toBe(true);
      expect(maintainJson.autoDeployTriggered).toBeGreaterThanOrEqual(1);
      expect(maintainJson.triggeredServerIds).toContain(queuedSrv.id);
      expect((maintainJson.actions || []).some((a) => a.includes("148.113.15.28"))).toBe(true);

      const poolAfter = await getOvhIpPoolSummary();
      const entry = poolAfter.entries.find((e) => e.publicIpv4 === "148.113.15.28");
      expect(entry?.region).toBe("in-mum");
      expect(entry?.tunnelPrivateIp).toBe("10.10.10.11");
      expect(entry?.bridge).toBe("vmbr1");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevEnv.PROXMOX_API_URL !== undefined) process.env.PROXMOX_API_URL = prevEnv.PROXMOX_API_URL;
      else delete process.env.PROXMOX_API_URL;
      if (prevEnv.PROXMOX_TOKEN_ID !== undefined) process.env.PROXMOX_TOKEN_ID = prevEnv.PROXMOX_TOKEN_ID;
      else delete process.env.PROXMOX_TOKEN_ID;
      if (prevEnv.PROXMOX_TOKEN_SECRET !== undefined) process.env.PROXMOX_TOKEN_SECRET = prevEnv.PROXMOX_TOKEN_SECRET;
      else delete process.env.PROXMOX_TOKEN_SECRET;
      if (prevEnv.PROXMOX_NODE !== undefined) process.env.PROXMOX_NODE = prevEnv.PROXMOX_NODE;
      else delete process.env.PROXMOX_NODE;
      if (prevEnv.SPARROWX_ADMIN_API_KEY !== undefined) process.env.SPARROWX_ADMIN_API_KEY = prevEnv.SPARROWX_ADMIN_API_KEY;
      else delete process.env.SPARROWX_ADMIN_API_KEY;
    }
  });

  it("maps OVH datacenter codes authoritatively and protects vmbr2 Mumbai India IPs from GeoIP mis-tagging", async () => {
    expect(mapOvhDatacenterToInfraRegion("os-bom1")).toBe("in-mum");
    expect(mapOvhDatacenterToInfraRegion("bom1")).toBe("in-mum");
    expect(mapOvhDatacenterToInfraRegion("sgp1")).toBe("sg-sin");
    expect(mapOvhDatacenterToInfraRegion("syd1")).toBe("au-syd");
    expect(mapOvhDatacenterToInfraRegion("gra7")).toBe("eu-fra");
    expect(mapOvhDatacenterToInfraRegion("bhs5")).toBe("us-east");
    expect(mapOvhDatacenterToInfraRegion("unknown-zone")).toBeNull();

    // Seed a Mumbai India vmbr2 IP whose third-party GeoIP wrongly returns FR
    const inAdd = await addOvhTunnelIp({
      publicIpv4: "148.113.20.88",
      tunnelPrivateIp: "10.10.20.88",
      gateway: "10.10.20.1",
      bridge: "vmbr2",
      region: "in-mum",
    });
    expect(inAdd.ok).toBe(true);

    const wrongGeoFetch = (async () =>
      new Response(
        JSON.stringify({ status: "success", countryCode: "FR", country: "France", city: "Paris" }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const recon = await reconcilePoolRegionsByGeo({ fetchImpl: wrongGeoFetch });
    expect(recon.updatedCount).toBe(0);
    const afterPool = await getOvhIpPoolSummary();
    const kept = afterPool.entries.find((e) => e.publicIpv4 === "148.113.20.88");
    expect(kept?.region).toBe("in-mum");
    expect(kept?.bridge).toBe("vmbr2");

    // OVH API datacenter zone overrides GeoIP when syncing a new India VPS IP
    const prevEnv = {
      OVH_APP_KEY: process.env.OVH_APP_KEY,
      OVH_APP_SECRET: process.env.OVH_APP_SECRET,
      OVH_CONSUMER_KEY: process.env.OVH_CONSUMER_KEY,
      OVH_ENDPOINT: process.env.OVH_ENDPOINT,
    };
    process.env.OVH_APP_KEY = "ak-dc";
    process.env.OVH_APP_SECRET = "as-dc";
    process.env.OVH_CONSUMER_KEY = "ck-dc";
    process.env.OVH_ENDPOINT = "ca";
    try {
      const ovhDcFetch = (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith("/auth/time")) {
          return new Response(JSON.stringify(Math.floor(Date.now() / 1000)), { status: 200 });
        }
        if (u.endsWith("/vps")) {
          return new Response(JSON.stringify(["vps-india.vps.ovh.ca"]), { status: 200 });
        }
        if (u.endsWith("/vps/vps-india.vps.ovh.ca")) {
          return new Response(JSON.stringify({ zone: "os-bom1" }), { status: 200 });
        }
        if (u.endsWith("/vps/vps-india.vps.ovh.ca/ips")) {
          return new Response(JSON.stringify(["148.113.20.95"]), { status: 200 });
        }
        if (u.endsWith("/dedicated/server") || u.endsWith("/ip")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("ip-api.com")) {
          return new Response(
            JSON.stringify({ status: "success", countryCode: "FR", country: "France", city: "Paris" }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      }) as unknown as typeof fetch;

      const syncRes = await syncOvhApiAdditionalIps({
        region: "auto",
        adaptRegionByGeo: true,
        fetchImpl: ovhDcFetch,
      });
      expect(syncRes.ok).toBe(true);
      expect(syncRes.added.map((e) => `${e.publicIpv4}:${e.region}:${e.bridge}`)).toEqual([
        "148.113.20.95:in-mum:vmbr2",
      ]);
    } finally {
      if (prevEnv.OVH_APP_KEY !== undefined) process.env.OVH_APP_KEY = prevEnv.OVH_APP_KEY;
      else delete process.env.OVH_APP_KEY;
      if (prevEnv.OVH_APP_SECRET !== undefined) process.env.OVH_APP_SECRET = prevEnv.OVH_APP_SECRET;
      else delete process.env.OVH_APP_SECRET;
      if (prevEnv.OVH_CONSUMER_KEY !== undefined) process.env.OVH_CONSUMER_KEY = prevEnv.OVH_CONSUMER_KEY;
      else delete process.env.OVH_CONSUMER_KEY;
      if (prevEnv.OVH_ENDPOINT !== undefined) process.env.OVH_ENDPOINT = prevEnv.OVH_ENDPOINT;
      else delete process.env.OVH_ENDPOINT;
    }
  });
});
