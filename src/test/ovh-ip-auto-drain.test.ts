import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addOvhTunnelIp,
  getOvhIpPoolSummary,
  resetOvhIpPoolForTests,
} from "@/lib/server/ovh-ip-pool.server";
import {
  clearInfraServerStoreForTests,
  drainAwaitingIpServers,
  executeServerAction,
  getManagedInfraServerById,
  listManagedInfraServers,
  provisionServerFromPaidOrder,
} from "@/lib/server/proxmox.server";

describe("OVH IP Pool Allocation & Awaiting-IP Auto-Drain", () => {
  const prevEnv = { ...process.env };
  let tempDir = "";
  let mockServer: http.Server | null = null;
  let mockPort = 0;
  let holdCloneTask = false;
  let extraMockVms: Array<Record<string, unknown>> = [];
  let recordedConfigBodies: string[] = [];

  async function startMockProxmoxServer(): Promise<number> {
    return await new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        const url = req.url || "/";
        const method = (req.method || "GET").toUpperCase();
        const bodyChunks: Buffer[] = [];
        req.on("data", (chunk) => {
          bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        req.on("end", () => {
          const reqBody = Buffer.concat(bodyChunks).toString("utf8");
          res.setHeader("Content-Type", "application/json");
          if (url.endsWith("/nodes") && method === "GET") {
            res.end(
              JSON.stringify({
                data: [
                  {
                    node: "spa",
                    status: "online",
                    maxcpu: 16,
                    maxmem: 64 * 1073741824,
                    mem: 12 * 1073741824,
                    uptime: 12345,
                  },
                ],
              }),
            );
            return;
          }
          if (url.includes("/cluster/nextid")) {
            res.end(JSON.stringify({ data: "405" }));
            return;
          }
          if (url.includes("/storage/local/content") && method === "GET") {
            res.end(
              JSON.stringify({
                data: [{ volid: "local:snippets/sparrowx-ssh.yaml", content: "snippets" }],
              }),
            );
            return;
          }
          if (
            url.includes("/qemu") &&
            method === "GET" &&
            !url.includes("/config") &&
            !url.includes("/status") &&
            !url.includes("/agent/")
          ) {
            res.end(
              JSON.stringify({
                data: [
                  { vmid: 9017, name: "ubuntu-24-04", template: 1, status: "stopped" },
                  ...extraMockVms,
                ],
              }),
            );
            return;
          }
          if (url.includes("/clone")) {
            res.end(
              JSON.stringify({ data: "UPID:spa:0001:0002:0003:qmclone:405:root@pam:" }),
            );
            return;
          }
          if (url.includes("/tasks/") && url.includes("/log")) {
            res.end(
              JSON.stringify({
                data: [
                  { n: 1, t: "create full clone of drive scsi0 (local-lvm:base-9017-disk-0)" },
                  { n: 2, t: "transferred 1.1 GiB of 2.2 GiB (50.00%)" },
                  ...(holdCloneTask ? [] : [{ n: 3, t: "TASK OK" }]),
                ],
              }),
            );
            return;
          }
          if (url.includes("/tasks/") && url.includes("/status")) {
            res.end(
              JSON.stringify({
                data: holdCloneTask
                  ? { status: "running" }
                  : { status: "stopped", exitstatus: "OK" },
              }),
            );
            return;
          }
          if (url.includes("/agent/get-fsinfo") && method === "GET") {
            res.end(
              JSON.stringify({
                data: {
                  result: [
                    {
                      mountpoint: "/",
                      type: "ext4",
                      "used-bytes": Math.round(6.42 * 1073741824),
                      "total-bytes": 40 * 1073741824,
                    },
                  ],
                },
              }),
            );
            return;
          }
          if (url.includes("/config") && method === "GET") {
            res.end(
              JSON.stringify({
                data: { scsi0: "local-lvm:vm-405-disk-0,size=10G", ide2: "local-lvm:cloudinit" },
              }),
            );
            return;
          }
          if (url.includes("/config") && method === "PUT") {
            recordedConfigBodies.push(reqBody);
            res.end(JSON.stringify({ data: null }));
            return;
          }
          res.end(JSON.stringify({ data: null }));
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        mockServer = server;
        resolve(port);
      });
    });
  }

  async function waitForProvisioningState(serverId: string, expected: string): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < 5000) {
      const srv = await getManagedInfraServerById(serverId);
      if (srv?.provisioningState === expected) return;
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  beforeEach(async () => {
    holdCloneTask = false;
    extraMockVms = [];
    recordedConfigBodies = [];
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sparrowx-ovh-ip-drain-"));
    mockPort = await startMockProxmoxServer();
    process.env.SPARROWX_DATA_DIR = tempDir;
    process.env.PROXMOX_API_URL = `http://127.0.0.1:${mockPort}`;
    process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
    process.env.PROXMOX_TOKEN_SECRET = "test-secret";
    process.env.PROXMOX_NODE = "spa";
    process.env.SPARROWX_ADMIN_API_KEY = "spx_test_admin_key_123456";
    resetOvhIpPoolForTests();
    clearInfraServerStoreForTests();
  });

  afterEach(async () => {
    holdCloneTask = false;
    extraMockVms = [];
    recordedConfigBodies = [];
    resetOvhIpPoolForTests();
    clearInfraServerStoreForTests();
    if (mockServer) {
      await new Promise<void>((resolve) => mockServer!.close(() => resolve()));
      mockServer = null;
    }
    process.env = { ...prevEnv };
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
  });

  it("queues orders in awaiting_ip when pool is empty, then auto-deploys once an IP pair is added", async () => {
    const initial = provisionServerFromPaidOrder({
      orderId: "ORD-TEST-405",
      ownerEmail: "client@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "xeon-test.sparrowx.local",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 40,
      bandwidthQuotaTb: 1,
    });

    expect(initial.id).toBe("srv-ord-test-405");
    await waitForProvisioningState("srv-ord-test-405", "awaiting_ip");

    const emptyPool = await getOvhIpPoolSummary();
    expect(emptyPool.total).toBe(0);

    const addRes = await addOvhTunnelIp({
      publicIpv4: "51.79.220.45",
      tunnelPrivateIp: "10.10.10.45",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
    });
    expect(addRes.ok).toBe(true);

    const drain = await drainAwaitingIpServers({ awaitCompletion: true });
    expect(drain.queuedCount).toBe(1);
    expect(drain.triggeredIds).toEqual(["srv-ord-test-405"]);
    expect(drain.completed[0]?.provisioningState).toBe("ready");
    expect(drain.completed[0]?.status).toBe("running");
    expect(drain.completed[0]?.ipv4).toBe("51.79.220.45");
    expect(drain.completed[0]?.tunnelPrivateIp).toBe("10.10.10.45");

    const afterPool = await getOvhIpPoolSummary();
    expect(afterPool.free).toBe(0);
    expect(afterPool.assigned).toBe(1);
  });

  it("POST /api/infra/ip-pool triggers autoDeployTriggered when adding a free OVH IP pair", async () => {
    provisionServerFromPaidOrder({
      orderId: "ORD-API-406",
      ownerEmail: "apiuser@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "api-test.sparrowx.local",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });

    await waitForProvisioningState("srv-ord-api-406", "awaiting_ip");

    const { Route } = await import("@/routes/api/infra/ip-pool");
    const postHandler = (Route.options.server as any)?.handlers?.POST;

    const res = await postHandler({
      request: new Request("https://infra.sparrowx.net/api/infra/ip-pool", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sparrowx-admin-key": "spx_test_admin_key_123456",
        },
        body: JSON.stringify({
          publicIpv4: "51.79.220.99",
          tunnelPrivateIp: "10.10.10.99",
          region: "sg-sin",
        }),
      }),
    });

    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      ok: boolean;
      autoDeployTriggered?: number;
      triggeredServerIds?: string[];
    };
    expect(json.ok).toBe(true);
    expect(json.autoDeployTriggered).toBe(1);
    expect(json.triggeredServerIds).toContain("srv-ord-api-406");

    await waitForProvisioningState("srv-ord-api-406", "ready");
    const readySrv = await getManagedInfraServerById("srv-ord-api-406");
    expect(readySrv?.ipv4).toBe("51.79.220.99");
    expect(readySrv?.status).toBe("running");
  });

  it("listManagedInfraServers auto-drains awaiting_ip servers when Proxmox is online and a free IP exists", async () => {
    provisionServerFromPaidOrder({
      orderId: "ORD-SYNC-407",
      ownerEmail: "syncuser@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "sync-test.sparrowx.local",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });

    await waitForProvisioningState("srv-ord-sync-407", "awaiting_ip");

    await addOvhTunnelIp({
      publicIpv4: "51.79.190.179",
      tunnelPrivateIp: "10.10.10.10",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
    });

    const summary = await listManagedInfraServers();
    expect(summary.proxmox.nodeOnline).toBe(true);

    await waitForProvisioningState("srv-ord-sync-407", "ready");
    const readySrv = await getManagedInfraServerById("srv-ord-sync-407");
    expect(readySrv?.ipv4).toBe("51.79.190.179");
    expect(readySrv?.status).toBe("running");
  });

  it("executeServerAction('start') on an awaiting_ip Xeon server triggers IP assignment + deployment instead of starting provisional VMID", async () => {
    provisionServerFromPaidOrder({
      orderId: "ORD-START-408",
      ownerEmail: "startuser@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "start-test.sparrowx.local",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });

    await waitForProvisioningState("srv-ord-start-408", "awaiting_ip");

    // Without a free IP, starting must return 409 and explain why rather than faking status='running'
    const blockedStart = await executeServerAction(
      { serverId: "srv-ord-start-408", action: "start" },
      { email: "startuser@sparrowx.net", isAdmin: false },
    );
    expect(blockedStart.ok).toBe(false);
    expect(blockedStart.statusCode).toBe(409);
    expect(blockedStart.message).toMatch(/No free IPv4 pairs/i);

    await addOvhTunnelIp({
      publicIpv4: "51.79.190.180",
      tunnelPrivateIp: "10.10.10.11",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
    });

    const triggeredStart = await executeServerAction(
      { serverId: "srv-ord-start-408", action: "start" },
      { email: "startuser@sparrowx.net", isAdmin: false },
    );
    expect(triggeredStart.ok).toBe(true);
    expect(triggeredStart.message).toMatch(/automated Proxmox VM provisioning started/i);

    await waitForProvisioningState("srv-ord-start-408", "ready");
    const readySrv = await getManagedInfraServerById("srv-ord-start-408");
    expect(readySrv?.ipv4).toBe("51.79.190.180");
    expect(readySrv?.status).toBe("running");
  });

  it("drainAwaitingIpServers({ includeFailed: true }) retries failed Xeon orders without an IP and returns a descriptive reason when idle", async () => {
    const emptyDrain = await drainAwaitingIpServers({ includeFailed: true });
    expect(emptyDrain.triggeredIds).toEqual([]);
    expect(emptyDrain.reason).toMatch(/No Intel Xeon servers currently waiting/i);

    // Force an initial template failure so server ends in provisioningState='failed' without an IPv4
    const savedUrl = process.env.PROXMOX_API_URL;
    await addOvhTunnelIp({
      publicIpv4: "51.79.190.181",
      tunnelPrivateIp: "10.10.10.12",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
    });
    process.env.PROXMOX_API_URL = "http://127.0.0.1:1"; // unreachable to trigger failure before clone

    provisionServerFromPaidOrder({
      orderId: "ORD-RETRY-409",
      ownerEmail: "retryuser@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "retry-test.sparrowx.local",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });

    await waitForProvisioningState("srv-ord-retry-409", "failed");
    const failedSrv = await getManagedInfraServerById("srv-ord-retry-409");
    expect(failedSrv?.provisioningState).toBe("failed");
    expect(failedSrv?.ipv4).toBe("Unassigned");

    process.env.PROXMOX_API_URL = savedUrl;

    const retryDrain = await drainAwaitingIpServers({
      awaitCompletion: true,
      includeFailed: true,
    });
    expect(retryDrain.triggeredIds).toEqual(["srv-ord-retry-409"]);
    expect(retryDrain.completed[0]?.provisioningState).toBe("ready");
    expect(retryDrain.completed[0]?.ipv4).toBe("51.79.190.181");
    expect(retryDrain.completed[0]?.status).toBe("running");
  });

  it("mirrors live Proxmox clone logs, preserves ordered specs during cloning, and populates liveMirror telemetry", async () => {
    await addOvhTunnelIp({
      publicIpv4: "51.79.190.182",
      tunnelPrivateIp: "10.10.10.13",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
    });

    holdCloneTask = true;
    extraMockVms = [
      {
        vmid: 405,
        name: "mirror-test",
        status: "stopped",
        qmpstatus: "prelaunch",
        cpus: 2,
        maxmem: 2 * 1073741824,
        mem: 0,
        maxdisk: 1 * 1073741824,
        disk: 0,
        diskread: 2 * 1024 * 1024,
        diskwrite: 512 * 1024 * 1024,
        netin: 12 * 1024,
        netout: 8 * 1024,
      },
    ];

    provisionServerFromPaidOrder({
      orderId: "ORD-MIRROR-410",
      ownerEmail: "mirror@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "mirror-test.sparrowx.local",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 40,
      bandwidthQuotaTb: 1,
    });

    // Wait until clone UPID is stored and task log lines have been polled at least once
    const startWait = Date.now();
    while (Date.now() - startWait < 5000) {
      const s = await getManagedInfraServerById("srv-ord-mirror-410");
      if (
        s?.provisioningState === "cloning" &&
        s.provisioningLogs?.some((l) => l.message.includes("50% complete"))
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 30));
    }

    const duringClone = await listManagedInfraServers();
    const cloningSrv = duringClone.servers.find((s) => s.id === "srv-ord-mirror-410");
    expect(cloningSrv).toBeDefined();
    expect(cloningSrv?.provisioningState).toBe("cloning");
    // Template had 2 GB RAM / 1 GB disk, but ordered plan 4 GB / 40 GB must be preserved while cloning
    expect(cloningSrv?.ramTotalGb).toBe(4);
    expect(cloningSrv?.diskTotalGb).toBe(40);
    expect(cloningSrv?.liveMirror).toEqual({
      qmpstatus: "prelaunch",
      diskReadMb: 2,
      diskWriteMb: 512,
      netInKb: 12,
      netOutKb: 8,
    });
    expect(
      cloningSrv?.provisioningLogs?.some((l) =>
        l.message.includes("Installing Ubuntu 24.04 LTS system image (50% complete)"),
      ),
    ).toBe(true);
    const internalTermRe = /\b(ovh|proxmox|vmbr1|wireguard|tunnel|scsi0|qmclone|local-lvm|cloning)\b/i;
    expect(cloningSrv?.provisioningMessage || "").not.toMatch(internalTermRe);
    expect(
      cloningSrv?.provisioningLogs?.every((l) => !internalTermRe.test(l.message)),
    ).toBe(true);

    holdCloneTask = false;
    await waitForProvisioningState("srv-ord-mirror-410", "ready");
    const readySrv = await getManagedInfraServerById("srv-ord-mirror-410");
    expect(readySrv?.provisioningProgressPct).toBe(100);
    expect(readySrv?.provisioningLogs?.some((l) => l.stage === "ready")).toBe(true);
    expect(readySrv?.provisioningMessage || "").not.toMatch(internalTermRe);
    expect(
      readySrv?.provisioningLogs?.every((l) => !internalTermRe.test(l.message)),
    ).toBe(true);

    expect(
      recordedConfigBodies.some((b) =>
        b.includes("cicustom=vendor%3Dlocal%3Asnippets%2Fsparrowx-ssh.yaml"),
      ),
    ).toBe(true);
    expect(readySrv?.initialRootPassword).toMatch(/^Spx!/);
    expect(readySrv?.initialPasswordGeneratedAt).toBeTruthy();

    const refreshed = await listManagedInfraServers();
    const refreshedSrv = refreshed.servers.find((s) => s.id === "srv-ord-mirror-410");
    expect(refreshedSrv?.initialRootPassword).toBe(readySrv?.initialRootPassword);
    expect(refreshedSrv?.initialPasswordGeneratedAt).toBe(
      readySrv?.initialPasswordGeneratedAt,
    );

    const dismissed = await executeServerAction(
      { serverId: "srv-ord-mirror-410", action: "dismiss-initial-password" },
      { email: "mirror@sparrowx.net", isAdmin: false },
    );
    expect(dismissed.ok).toBe(true);
    expect(dismissed.server?.initialRootPassword).toBeUndefined();
    const afterDismiss = await getManagedInfraServerById("srv-ord-mirror-410");
    expect(afterDismiss?.initialRootPassword).toBeUndefined();
  });

  it("populates real diskUsedGb from guest agent and flags telemetryLive=false when compute node is unreachable", async () => {
    await addOvhTunnelIp({
      publicIpv4: "51.79.190.183",
      tunnelPrivateIp: "10.10.10.14",
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
    });

    extraMockVms = [
      {
        vmid: 405,
        name: "live-telemetry-vm",
        status: "running",
        qmpstatus: "running",
        cpu: 0.24,
        cpus: 2,
        maxmem: 4 * 1073741824,
        mem: 1.5 * 1073741824,
        maxdisk: 40 * 1073741824,
        disk: 0,
        uptime: 950,
        netin: 512 * 1024 * 1024,
        netout: 512 * 1024 * 1024,
      },
    ];

    provisionServerFromPaidOrder({
      orderId: "ORD-TELEM-411",
      ownerEmail: "telem@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "telem.sparrowx.local",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 40,
      bandwidthQuotaTb: 1,
    });

    await waitForProvisioningState("srv-ord-telem-411", "ready");
    const liveSummary = await listManagedInfraServers();
    const liveSrv = liveSummary.servers.find((s) => s.id === "srv-ord-telem-411");
    expect(liveSrv?.telemetryLive).toBe(true);
    expect(liveSrv?.cpuUsagePct).toBe(24);
    expect(liveSrv?.uptimeSeconds).toBe(950);
    expect(liveSrv?.diskUsedGb).toBe(6.42);

    const savedUrl = process.env.PROXMOX_API_URL;
    process.env.PROXMOX_API_URL = "http://127.0.0.1:1";
    const offlineSummary = await listManagedInfraServers();
    process.env.PROXMOX_API_URL = savedUrl;

    expect(offlineSummary.proxmox.nodeOnline).toBe(false);
    const offlineSrv = offlineSummary.servers.find((s) => s.id === "srv-ord-telem-411");
    expect(offlineSrv?.telemetryLive).toBe(false);
  });
});
