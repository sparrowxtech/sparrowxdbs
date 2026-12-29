import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addOvhTunnelIp,
  allocateOvhTunnelIp,
  expandOvhIpEntry,
  getOvhConnectionHealth,
  getOvhIpPoolSummary,
  resetOvhIpPoolForTests,
  syncOvhApiAdditionalIps,
} from "@/services/infra/server/ovh-ip-pool.server";
import {
  clearInfraServerStoreForTests,
  getManagedInfraServerById,
  getProxmoxConnectionHealth,
  probeProxmoxClusterHealth,
  provisionServerFromPaidOrder,
  recoverRunningFailedSshServers,
  resetProxmoxConnectionHealthForTests,
} from "@/services/infra/server/proxmox.server";
import {
  getInfraMaintainerStatus,
  pauseInfraMaintainer,
  resetInfraMaintainerForTests,
  resumeInfraMaintainer,
  runInfraMaintainerCycle,
  simulateStaleMaintainerLockForTests,
} from "@/services/infra/server/infra-maintainer.server";

describe("Proxmox/OVH Connection Hardening & Autonomous Infra Maintainer", () => {
  const prevEnv = { ...process.env };
  let tempDir = "";

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sparrowx-maintainer-"));
    process.env.SPARROWX_DATA_DIR = tempDir;
    resetOvhIpPoolForTests();
    clearInfraServerStoreForTests();
    resetProxmoxConnectionHealthForTests();
    resetInfraMaintainerForTests();
  });

  afterEach(() => {
    process.env = { ...prevEnv };
    resetOvhIpPoolForTests();
    clearInfraServerStoreForTests();
    resetProxmoxConnectionHealthForTests();
    resetInfraMaintainerForTests();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors on Windows
    }
  });

  it("retries transient Proxmox HTTP 595 and fails fast on HTTP 401", async () => {
    let calls = 0;
    let mode: "595-then-ok" | "401" = "595-then-ok";
    const server = http.createServer((_req, res) => {
      calls += 1;
      res.setHeader("Content-Type", "application/json");
      if (mode === "401") {
        res.statusCode = 401;
        res.end(JSON.stringify({ data: null }));
        return;
      }
      if (calls === 1) {
        res.statusCode = 595;
        res.end(JSON.stringify({ data: null, message: "cluster sync busy" }));
        return;
      }
      res.end(
        JSON.stringify({
          data: [{ node: "spa", status: "online", maxcpu: 40, maxmem: 256 * 1073741824, mem: 18 * 1073741824, uptime: 999 }],
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    process.env.PROXMOX_API_URL = `http://127.0.0.1:${port}`;
    process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
    process.env.PROXMOX_TOKEN_SECRET = "test-secret";
    process.env.PROXMOX_NODE = "spa";

    try {
      const okRes = await probeProxmoxClusterHealth();
      expect(okRes.ok).toBe(true);
      expect(calls).toBe(2);
      const healthy = getProxmoxConnectionHealth();
      expect(healthy.state).toBe("healthy");
      expect(healthy.retriesSucceeded).toBe(1);
      expect(healthy.consecutiveFailures).toBe(0);

      // 401 must fail fast without retrying
      calls = 0;
      mode = "401";
      const failRes = await probeProxmoxClusterHealth();
      expect(failRes.ok).toBe(false);
      expect(calls).toBe(1);
      expect(getProxmoxConnectionHealth().state).toBe("degraded");
      expect(getProxmoxConnectionHealth().consecutiveFailures).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("expands /30 failover blocks safely and fails over OVH endpoint ca -> eu with GeoIP", async () => {
    const expanded30 = expandOvhIpEntry("148.113.43.8/30");
    expect(expanded30.ips).toHaveLength(4);
    expect(expanded30.ips).toContain("148.113.43.8");
    expect(expanded30.ips).toContain("148.113.43.11");

    const skippedWide = expandOvhIpEntry("148.113.43.0/24");
    expect(skippedWide.ips).toHaveLength(0);
    expect(skippedWide.skippedNote).toMatch(/wide CIDR/i);

    process.env.OVH_APP_KEY = "ak-test";
    process.env.OVH_APP_SECRET = "as-test";
    process.env.OVH_CONSUMER_KEY = "ck-test";
    delete process.env.OVH_ENDPOINT;

    const mockFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.startsWith("https://ca.api.ovh.com/1.0/auth/time")) {
        return new Response(JSON.stringify(Math.floor(Date.now() / 1000)), { status: 200 });
      }
      if (u.startsWith("https://ca.api.ovh.com/1.0/")) {
        // Simulate wrong region credentials on ca -> immediate failover to eu
        return new Response(JSON.stringify({ message: "Invalid credentials" }), { status: 401 });
      }
      if (u.startsWith("https://eu.api.ovh.com/1.0/auth/time")) {
        return new Response(JSON.stringify(Math.floor(Date.now() / 1000)), { status: 200 });
      }
      if (u.endsWith("/eu.api.ovh.com/1.0/ip") || u.includes("eu.api.ovh.com/1.0/ip")) {
        return new Response(JSON.stringify(["51.79.190.20/30", "51.79.190.0/24"]), { status: 200 });
      }
      if (u.includes("eu.api.ovh.com/1.0/vps") || u.includes("eu.api.ovh.com/1.0/dedicated/server")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes("ip-api.com")) {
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
    expect(res.endpointUsed).toBe("eu");
    expect(res.discoveredCount).toBe(4);
    expect(res.added).toHaveLength(4);
    expect(res.added.every((e) => e.region === "sg-sin")).toBe(true);
    expect(res.skipped.some((s) => /wide CIDR/i.test(s))).toBe(true);

    const health = getOvhConnectionHealth();
    expect(health.state).toBe("healthy");
    expect(health.activeEndpoint).toBe("eu");
    expect(health.lastDiscoveredCount).toBe(4);
  });

  it("recovers stale maintainer lock, releases orphaned IPs, never throws, and toggles pause/resume", async () => {
    delete process.env.PROXMOX_API_URL;
    delete process.env.OVH_APP_KEY;

    // Seed an orphaned assigned IP belonging to a deleted/missing server
    await addOvhTunnelIp({
      publicIpv4: "148.113.15.99",
      tunnelPrivateIp: "10.10.20.99",
      gateway: "10.10.20.1",
      bridge: "vmbr2",
      region: "in-mum",
    });
    await allocateOvhTunnelIp({
      serverId: "srv-deleted-ghost",
      vmid: 999,
      ownerEmail: "ghost@sparrowx.net",
      region: "in-mum",
    });

    // Simulate a wedged maintainer lock older than 90s
    simulateStaleMaintainerLockForTests(120_000);

    const cycle = await runInfraMaintainerCycle({
      trigger: "manual",
      forceAdoptCrossRegion: true,
      syncOvh: true,
    });
    expect(cycle.ok).toBe(true);
    expect(cycle.releasedOrphans).toBe(1);
    expect(cycle.actions.some((a) => /stale maintainer lock/i.test(a))).toBe(true);
    expect(cycle.actions.some((a) => /148\.113\.15\.99/.test(a))).toBe(true);

    const poolAfter = await getOvhIpPoolSummary();
    expect(poolAfter.entries.find((e) => e.publicIpv4 === "148.113.15.99")?.status).toBe("free");

    // Pause / resume state machine
    expect(pauseInfraMaintainer().state).toBe("paused");
    expect(resumeInfraMaintainer().state).not.toBe("paused");
    expect(getInfraMaintainerStatus().totalRuns).toBe(1);
    expect(getInfraMaintainerStatus().totalFixes).toBeGreaterThanOrEqual(1);

    // Ensure queued server won't crash maintainer when Proxmox is unconfigured
    provisionServerFromPaidOrder({
      orderId: "MNT-QUEUE-1",
      planId: "xeon-vps-4",
      planName: "Core VPS-4",
      category: "vps",
      hostname: "mnt-q1.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24-04",
      monthlyPriceInr: 499,
    });
    const secondCycle = await runInfraMaintainerCycle({ trigger: "scheduled" });
    expect(secondCycle.ok).toBe(true);
  });

  it("promotes a running VM stuck in failed SSH state back to ready when SSH responds", async () => {
    delete process.env.PROXMOX_API_URL;
    const srv = provisionServerFromPaidOrder({
      orderId: "SSH-REC-409",
      planId: "xeon-vps-4",
      planName: "Core VPS-4",
      category: "vps",
      hostname: "xeon-vps-4.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24-04",
      monthlyPriceInr: 499,
    });
    srv.status = "running";
    srv.provisioningState = "failed";
    srv.ipv4 = "148.113.15.28";
    srv.tunnelPrivateIp = "10.10.10.11";
    srv.provisioningMessage = "The VM is running at 148.113.15.28, but SSH did not answer within 90 seconds.";

    const rec = await recoverRunningFailedSshServers({
      probeFn: async (host) => host === "148.113.15.28",
    });
    expect(rec.checkedCount).toBe(1);
    expect(rec.recoveredIds).toEqual([srv.id]);

    const updated = await getManagedInfraServerById(srv.id);
    expect(updated?.provisioningState).toBe("ready");
    expect(updated?.provisioningMessage).toMatch(/SSH verified/i);
  });
});
