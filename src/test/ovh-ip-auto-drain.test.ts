import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addOvhTunnelIp,
  getOvhIpPoolSummary,
  resetOvhIpPoolForTests,
} from "@/services/infra/server/ovh-ip-pool.server";
import {
  clearInfraServerStoreForTests,
  drainAwaitingIpServers,
  executeServerAction,
  getManagedInfraServerById,
  listManagedInfraServers,
  listQueuedAwaitingIpServers,
  provisionServerFromPaidOrder,
} from "@/services/infra/server/proxmox.server";

describe("OVH IP Pool Allocation & Awaiting-IP Auto-Drain", () => {
  const prevEnv = { ...process.env };
  let tempDir = "";
  let mockServer: http.Server | null = null;
  let mockPort = 0;
  let holdCloneTask = false;
  let extraMockVms: Array<Record<string, unknown>> = [];
  let recordedConfigBodies: string[] = [];
  let mockVmConfigs: Record<number, Record<string, unknown>> = {};
  let mockVmOsInfo: Record<number, Record<string, unknown>> = {};
  let mockVmNetIfaces: Record<number, Array<Record<string, unknown>>> = {};
  let mockVmStatuses: Record<number, Record<string, unknown>> = {};
  let deletedVmids: number[] = [];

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
          if (url.includes("/agent/get-osinfo") && method === "GET") {
            const m = url.match(/\/qemu\/(\d+)\//);
            const vmid = m?.[1] ? Number(m[1]) : 0;
            if (mockVmOsInfo[vmid]) {
              res.end(JSON.stringify({ data: { result: mockVmOsInfo[vmid] } }));
              return;
            }
            res.statusCode = 500;
            res.end(JSON.stringify({ data: null }));
            return;
          }
          if (url.includes("/agent/network-get-interfaces") && method === "GET") {
            const m = url.match(/\/qemu\/(\d+)\//);
            const vmid = m?.[1] ? Number(m[1]) : 0;
            if (mockVmNetIfaces[vmid]) {
              res.end(JSON.stringify({ data: { result: mockVmNetIfaces[vmid] } }));
              return;
            }
            res.statusCode = 500;
            res.end(JSON.stringify({ data: null }));
            return;
          }
          if (url.includes("/status/current") && method === "GET") {
            const m = url.match(/\/qemu\/(\d+)\//);
            const vmid = m?.[1] ? Number(m[1]) : 0;
            res.end(
              JSON.stringify({
                data: mockVmStatuses[vmid] || { status: "running", uptime: 100 },
              }),
            );
            return;
          }
          if (url.includes("/status/stop") && method === "POST") {
            const m = url.match(/\/qemu\/(\d+)\//);
            const vmid = m?.[1] ? Number(m[1]) : 0;
            res.end(
              JSON.stringify({
                data: `UPID:spa:0001:0002:0003:qmstop:${vmid}:root@pam:`,
              }),
            );
            return;
          }
          if (method === "DELETE" && /\/qemu\/(\d+)/.test(url)) {
            const m = url.match(/\/qemu\/(\d+)/);
            const vmid = m?.[1] ? Number(m[1]) : 0;
            deletedVmids.push(vmid);
            res.end(
              JSON.stringify({
                data: `UPID:spa:0001:0002:0003:qmdestroy:${vmid}:root@pam:`,
              }),
            );
            return;
          }
          if (url.includes("/config") && method === "GET") {
            const m = url.match(/\/qemu\/(\d+)\//);
            const vmid = m?.[1] ? Number(m[1]) : 0;
            res.end(
              JSON.stringify({
                data: mockVmConfigs[vmid] || {
                  scsi0: "local-lvm:vm-405-disk-0,size=10G",
                  ide2: "local-lvm:cloudinit",
                },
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
    mockVmConfigs = {};
    mockVmOsInfo = {};
    mockVmNetIfaces = {};
    mockVmStatuses = {};
    deletedVmids = [];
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
    mockVmConfigs = {};
    mockVmOsInfo = {};
    mockVmNetIfaces = {};
    mockVmStatuses = {};
    deletedVmids = [];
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
    expect(triggeredStart.message).toMatch(/automated SparrowX Cloud provisioning started/i);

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

  it("routes Singapore (vmbr1 / 10.10.10.x) and Mumbai India (vmbr2 / 10.10.20.x) strictly to matching pools and Proxmox net0/ipconfig0", async () => {
    await addOvhTunnelIp({
      publicIpv4: "51.79.221.10",
      tunnelPrivateIp: "10.10.10.10",
      region: "sg-sin",
    });
    await addOvhTunnelIp({
      publicIpv4: "148.113.20.10",
      tunnelPrivateIp: "10.10.20.10",
      region: "in-mum",
    });

    provisionServerFromPaidOrder({
      orderId: "ORD-SG-501",
      ownerEmail: "sg@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "sg-node.sparrowx.local",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });
    await waitForProvisioningState("srv-ord-sg-501", "ready");

    provisionServerFromPaidOrder({
      orderId: "ORD-IN-502",
      ownerEmail: "in@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "in-node.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });
    await waitForProvisioningState("srv-ord-in-502", "ready");

    const sgSrv = await getManagedInfraServerById("srv-ord-sg-501");
    const inSrv = await getManagedInfraServerById("srv-ord-in-502");
    expect(sgSrv?.ipv4).toBe("51.79.221.10");
    expect(sgSrv?.tunnelBridge).toBe("vmbr1");
    expect(sgSrv?.tunnelGateway).toBe("10.10.10.1");
    expect(inSrv?.ipv4).toBe("148.113.20.10");
    expect(inSrv?.tunnelBridge).toBe("vmbr2");
    expect(inSrv?.tunnelGateway).toBe("10.10.20.1");

    const decodedBodies = recordedConfigBodies.map((b) => decodeURIComponent(b));
    expect(
      decodedBodies.some(
        (b) =>
          b.includes("bridge=vmbr1") && b.includes("ip=10.10.10.10/24,gw=10.10.10.1"),
      ),
    ).toBe(true);
    expect(
      decodedBodies.some(
        (b) =>
          b.includes("bridge=vmbr2") && b.includes("ip=10.10.20.10/24,gw=10.10.20.1"),
      ),
    ).toBe(true);
  });

  it("enforces strict region isolation during drain (SG IP never drains IN server and vice versa)", async () => {
    provisionServerFromPaidOrder({
      orderId: "ORD-ISO-IN-1",
      ownerEmail: "in@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "iso-in.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });
    await waitForProvisioningState("srv-ord-iso-in-1", "awaiting_ip");

    await addOvhTunnelIp({
      publicIpv4: "51.79.222.50",
      tunnelPrivateIp: "10.10.10.50",
      region: "sg-sin",
    });

    const sgDrain = await drainAwaitingIpServers({ awaitCompletion: true });
    expect(sgDrain.triggeredIds).toEqual([]);
    expect((await getManagedInfraServerById("srv-ord-iso-in-1"))?.provisioningState).toBe(
      "awaiting_ip",
    );

    await addOvhTunnelIp({
      publicIpv4: "148.113.222.50",
      tunnelPrivateIp: "10.10.20.50",
      region: "in-mum",
    });
    const inDrain = await drainAwaitingIpServers({ awaitCompletion: true, region: "in-mum" });
    expect(inDrain.triggeredIds).toEqual(["srv-ord-iso-in-1"]);
    expect(inDrain.completed[0]?.ipv4).toBe("148.113.222.50");
  });

  it("fires SPARROWX_IP_REQUEST_WEBHOOK_URL with region, bridge, gateway, priority, and queuePosition when queued", async () => {
    const received: Array<Record<string, unknown>> = [];
    const webhookServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on("end", () => {
        received.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>);
        res.statusCode = 200;
        res.end("ok");
      });
    });
    await new Promise<void>((resolve) => webhookServer.listen(0, "127.0.0.1", () => resolve()));
    const whAddr = webhookServer.address();
    const whPort = typeof whAddr === "object" && whAddr ? whAddr.port : 0;
    process.env.SPARROWX_IP_REQUEST_WEBHOOK_URL = `http://127.0.0.1:${whPort}/ip-needed`;

    try {
      provisionServerFromPaidOrder({
        orderId: "ORD-WH-IN-1",
        ownerEmail: "buyer@sparrowx.net",
        planId: "xeon-vps-1",
        planName: "Xeon Gold-1",
        category: "vps",
        hostname: "wh-in.sparrowx.local",
        region: "in-mum",
        os: "Ubuntu 24.04 LTS",
        osId: "ubuntu-24",
        monthlyPriceInr: 699,
      });

      const start = Date.now();
      while (received.length === 0 && Date.now() - start < 4000) {
        await new Promise((r) => setTimeout(r, 30));
      }
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        event: "ip_pool_exhausted",
        region: "in-mum",
        regionLabel: "Mumbai, India",
        bridge: "vmbr2",
        gateway: "10.10.20.1",
        serverId: "srv-ord-wh-in-1",
        hostname: "wh-in.sparrowx.local",
        queuePosition: 1,
      });
      expect(typeof received[0]?.priority).toBe("number");
    } finally {
      delete process.env.SPARROWX_IP_REQUEST_WEBHOOK_URL;
      await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
    }
  });

  it("attaches newly added India IPs sequentially one by one in strict priority + FIFO order", async () => {
    provisionServerFromPaidOrder({
      orderId: "ORD-PRIO-1",
      ownerEmail: "first@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "prio-first.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });
    await waitForProvisioningState("srv-ord-prio-1", "awaiting_ip");
    await new Promise((r) => setTimeout(r, 25));

    provisionServerFromPaidOrder({
      orderId: "ORD-PRIO-2",
      ownerEmail: "second@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "prio-second.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });
    await waitForProvisioningState("srv-ord-prio-2", "awaiting_ip");
    await new Promise((r) => setTimeout(r, 25));

    provisionServerFromPaidOrder({
      orderId: "ORD-PRIO-VIP",
      ownerEmail: "vip@sparrowx.net",
      planId: "xeon-vds-1",
      planName: "Xeon VDS-1",
      category: "vds",
      hostname: "prio-vip.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 2999,
    });
    await waitForProvisioningState("srv-ord-prio-vip", "awaiting_ip");

    const queue = listQueuedAwaitingIpServers("in-mum");
    expect(queue.map((q) => q.id)).toEqual([
      "srv-ord-prio-vip",
      "srv-ord-prio-1",
      "srv-ord-prio-2",
    ]);

    // Add 2 India IPs (oldest IP .10 should go to VIP, next .11 to FIFO #1, FIFO #2 stays queued)
    await addOvhTunnelIp({
      publicIpv4: "148.113.50.10",
      tunnelPrivateIp: "10.10.20.10",
      region: "in-mum",
    });
    await new Promise((r) => setTimeout(r, 15));
    await addOvhTunnelIp({
      publicIpv4: "148.113.50.11",
      tunnelPrivateIp: "10.10.20.11",
      region: "in-mum",
    });

    const drain = await drainAwaitingIpServers({ awaitCompletion: true, region: "in-mum" });
    expect(drain.triggeredIds).toEqual(["srv-ord-prio-vip", "srv-ord-prio-1"]);
    expect(drain.completed.map((s) => [s.id, s.ipv4])).toEqual([
      ["srv-ord-prio-vip", "148.113.50.10"],
      ["srv-ord-prio-1", "148.113.50.11"],
    ]);
    expect((await getManagedInfraServerById("srv-ord-prio-2"))?.provisioningState).toBe(
      "awaiting_ip",
    );
  });

  it("POST /api/infra/ip-pool action='set_priority' reorders the awaiting_ip queue before drain", async () => {
    provisionServerFromPaidOrder({
      orderId: "ORD-BOOST-A",
      ownerEmail: "a@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "boost-a.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });
    await waitForProvisioningState("srv-ord-boost-a", "awaiting_ip");
    await new Promise((r) => setTimeout(r, 20));

    provisionServerFromPaidOrder({
      orderId: "ORD-BOOST-B",
      ownerEmail: "b@sparrowx.net",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "boost-b.sparrowx.local",
      region: "in-mum",
      os: "Ubuntu 24.04 LTS",
      osId: "ubuntu-24",
      monthlyPriceInr: 699,
    });
    await waitForProvisioningState("srv-ord-boost-b", "awaiting_ip");

    const { Route } = await import("@/routes/api/infra/ip-pool");
    const postHandler = (Route.options.server as any)?.handlers?.POST;
    const boostRes = await postHandler({
      request: new Request("https://infra.sparrowx.net/api/infra/ip-pool", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sparrowx-admin-key": "spx_test_admin_key_123456",
        },
        body: JSON.stringify({
          action: "set_priority",
          serverId: "srv-ord-boost-b",
          priority: 500,
        }),
      }),
    });
    expect(boostRes.status).toBe(200);
    const boostJson = (await boostRes.json()) as {
      ok: boolean;
      queuedServers: Array<{ id: string; queuePosition: number }>;
    };
    expect(boostJson.ok).toBe(true);
    expect(boostJson.queuedServers[0]?.id).toBe("srv-ord-boost-b");
    expect(boostJson.queuedServers[0]?.queuePosition).toBe(1);

    await addOvhTunnelIp({
      publicIpv4: "148.113.60.10",
      tunnelPrivateIp: "10.10.20.10",
      region: "in-mum",
    });
    const drain = await drainAwaitingIpServers({ awaitCompletion: true, region: "in-mum" });
    expect(drain.triggeredIds).toEqual(["srv-ord-boost-b"]);
    expect(drain.completed[0]?.ipv4).toBe("148.113.60.10");
    expect((await getManagedInfraServerById("srv-ord-boost-a"))?.provisioningState).toBe(
      "awaiting_ip",
    );
  });

  it("hydrates real IPv4, region, tunnel config, and OS from Proxmox config and guest agent for discovered VMs", async () => {
    await addOvhTunnelIp({
      publicIpv4: "139.99.210.10",
      tunnelPrivateIp: "10.10.20.10",
      gateway: "10.10.20.1",
      bridge: "vmbr2",
      region: "in-mum",
    });

    extraMockVms = [
      {
        vmid: 104,
        name: "in-test-vps",
        status: "running",
        cpu: 0.006,
        cpus: 4,
        mem: Math.round(6.11 * 1073741824),
        maxmem: Math.round(30.3 * 1073741824),
        disk: Math.round(6.64 * 1073741824),
        maxdisk: 300 * 1073741824,
        uptime: 3600,
      },
      {
        vmid: 105,
        name: "test-vps-2",
        status: "stopped",
        cpu: 0,
        cpus: 2,
        mem: 0,
        maxmem: 4 * 1073741824,
        disk: 0,
        maxdisk: 50 * 1073741824,
        uptime: 0,
      },
    ];

    mockVmConfigs = {
      104: {
        net0: "virtio=AA:BB:CC:DD:EE:04,bridge=vmbr2",
        ipconfig0: "ip=10.10.20.10/24,gw=10.10.20.1",
      },
      105: {
        net0: "virtio=AA:BB:CC:DD:EE:05,bridge=vmbr2",
        ipconfig0: "ip=10.10.20.11/24,gw=10.10.20.1",
      },
    };
    mockVmOsInfo = {
      104: { "pretty-name": "Ubuntu 24.04.2 LTS" },
    };
    mockVmNetIfaces = {
      104: [
        {
          name: "eth0",
          "ip-addresses": [
            { "ip-address-type": "ipv4", "ip-address": "10.10.20.10", prefix: 24 },
          ],
        },
      ],
    };

    const { servers } = await listManagedInfraServers({ bypassCache: true });
    const vm104 = servers.find((s) => s.vmid === 104);
    expect(vm104).toBeDefined();
    expect(vm104?.ipv4).toBe("139.99.210.10");
    expect(vm104?.tunnelPrivateIp).toBe("10.10.20.10");
    expect(vm104?.tunnelBridge).toBe("vmbr2");
    expect(vm104?.tunnelGateway).toBe("10.10.20.1");
    expect(vm104?.region).toBe("Mumbai, India");
    expect(vm104?.os).toBe("Ubuntu 24.04.2 LTS");

    const poolAfter = await getOvhIpPoolSummary();
    expect(poolAfter.assigned).toBe(1);
    const bound = poolAfter.entries.find((e) => e.publicIpv4 === "139.99.210.10");
    expect(bound?.assignedVmid).toBe(104);

    const vm105 = servers.find((s) => s.vmid === 105);
    expect(vm105).toBeDefined();
    expect(vm105?.ipv4).toBe("10.10.20.11");
    expect(vm105?.tunnelPrivateIp).toBe("10.10.20.11");
    expect(vm105?.tunnelBridge).toBe("vmbr2");
    expect(vm105?.region).toBe("Mumbai, India");
  });

  it("admin terminate completely removes a discovered VM, releases its IP, and hides it even if Proxmox briefly lists it", async () => {
    await addOvhTunnelIp({
      publicIpv4: "139.99.210.10",
      tunnelPrivateIp: "10.10.20.10",
      gateway: "10.10.20.1",
      bridge: "vmbr2",
      region: "in-mum",
    });

    extraMockVms = [
      {
        vmid: 104,
        name: "in-test-vps",
        status: "running",
        cpu: 0.01,
        cpus: 4,
        mem: 2 * 1073741824,
        maxmem: 8 * 1073741824,
        disk: 5 * 1073741824,
        maxdisk: 100 * 1073741824,
        uptime: 500,
      },
    ];
    mockVmConfigs = {
      104: {
        net0: "virtio=AA:BB:CC:DD:EE:04,bridge=vmbr2",
        ipconfig0: "ip=10.10.20.10/24,gw=10.10.20.1",
      },
    };
    mockVmStatuses = {
      104: { status: "running", uptime: 500 },
    };

    const before = await listManagedInfraServers({ bypassCache: true });
    expect(before.servers.some((s) => s.id === "pve-spa-104")).toBe(true);

    const termRes = await executeServerAction(
      { serverId: "pve-spa-104", action: "terminate" },
      { email: "admin@sparrowx.net", isAdmin: true },
    );
    expect(termRes.ok).toBe(true);
    expect(deletedVmids).toContain(104);

    // Even while Proxmox briefly still reports VM 104, tombstone prevents it from reappearing
    const afterImmediate = await listManagedInfraServers({ bypassCache: true });
    expect(afterImmediate.servers.some((s) => s.id === "pve-spa-104" || s.vmid === 104)).toBe(false);

    // Once Proxmox finishes purging VM 104, it remains gone
    extraMockVms = [];
    const afterPurge = await listManagedInfraServers({ bypassCache: true });
    expect(afterPurge.servers.some((s) => s.id === "pve-spa-104" || s.vmid === 104)).toBe(false);

    const poolAfter = await getOvhIpPoolSummary();
    const released = poolAfter.entries.find((e) => e.publicIpv4 === "139.99.210.10");
    expect(released?.status).toBe("free");
    expect(released?.assignedVmid).toBeUndefined();
    expect(released?.assignedServerId).toBeUndefined();
  });

  it("syncs VPS termination to Paymenter and removes the terminated VPS from Master Client Area overview", async () => {
    const pay = await import("@/services/billing/server/paymenter-engine.server");
    const { getUnifiedClientOverview } = await import(
      "@/services/platform/server/unified-client-services.server"
    );
    pay.resetPaymenterStoreForTests();

    try {
      await addOvhTunnelIp({
        publicIpv4: "139.99.210.20",
        tunnelPrivateIp: "10.10.20.20",
        gateway: "10.10.20.1",
        bridge: "vmbr2",
        region: "in-mum",
      });

      const created = provisionServerFromPaidOrder({
        orderId: "ORD-MASTER-901",
        ownerEmail: "client@sparrowx.net",
        planId: "xeon-vps-1",
        planName: "Core VPS-1",
        category: "vps",
        hostname: "core-901.sparrowx.net",
        region: "in-mum",
        os: "Ubuntu 24.04 LTS",
        osId: "ubuntu-24",
        monthlyPriceInr: 420,
      });
      await waitForProvisioningState(created.id, "ready");

      await pay.syncPaidOrderToPaymenterEngine({
        orderId: "ORD-MASTER-901",
        customerEmail: "client@sparrowx.net",
        customerName: "Client",
        service: "infra",
        planId: "xeon-vps-1",
        planName: "Core VPS-1",
        amountInr: 420,
        method: "coins",
        status: "PAID",
        paidAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        provisionedServer: { id: created.id, hostname: created.hostname },
      } as unknown as Parameters<typeof pay.syncPaidOrderToPaymenterEngine>[0]);

      const beforeOverview = await getUnifiedClientOverview({
        sub: "USR-CLIENT-901",
        uid: "12345",
        email: "client@sparrowx.net",
        fullName: "Client",
        role: "client",
        tenantId: null,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      expect(beforeOverview.services.filter((s) => s.kind === "infra")).toHaveLength(1);
      expect((await pay.getClientBillingDashboard("client@sparrowx.net")).kpis.activeServices).toBe(1);

      const termRes = await executeServerAction(
        { serverId: created.id, action: "terminate" },
        { email: "admin@sparrowx.net", isAdmin: true },
      );
      expect(termRes.ok).toBe(true);

      const afterServices = await pay.listServicesForEmail("client@sparrowx.net");
      expect(afterServices[0]?.status).toBe("terminated");
      expect(afterServices[0]?.autoRenew).toBe(false);
      expect((await pay.getClientBillingDashboard("client@sparrowx.net")).kpis.activeServices).toBe(0);

      const afterOverview = await getUnifiedClientOverview({
        sub: "USR-CLIENT-901",
        uid: "12345",
        email: "client@sparrowx.net",
        fullName: "Client",
        role: "client",
        tenantId: null,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      expect(afterOverview.services.filter((s) => s.kind === "infra")).toHaveLength(0);
    } finally {
      pay.resetPaymenterStoreForTests();
    }
  });

  it("self-heals orphaned active Paymenter infra records so deleted VPSes never reappear in Master Client Area", async () => {
    const pay = await import("@/services/billing/server/paymenter-engine.server");
    const { getUnifiedClientOverview } = await import(
      "@/services/platform/server/unified-client-services.server"
    );
    pay.resetPaymenterStoreForTests();

    try {
      await pay.adminGrantOrCreateService({
        email: "atchukriz@gmail.com",
        serviceKey: "infra",
        productName: "Core VPS-1",
        planId: "xeon-vps-1",
        billingCycle: "monthly",
        priceInr: 420,
        status: "active",
        provisionRef: "srv-spx681dea24a326",
        orderId: "SPX681DEA24A326",
      });

      const overview = await getUnifiedClientOverview({
        sub: "USR-ATCHU",
        uid: "48291",
        email: "atchukriz@gmail.com",
        fullName: "Atchu Kriz",
        role: "client",
        tenantId: null,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      expect(overview.services.filter((s) => s.kind === "infra")).toHaveLength(0);

      // Give best-effort background heal a tick to finish persisting
      await new Promise((r) => setTimeout(r, 50));
      const healed = await pay.listServicesForEmail("atchukriz@gmail.com");
      expect(healed[0]?.status).toBe("terminated");
      expect(healed[0]?.autoRenew).toBe(false);
    } finally {
      pay.resetPaymenterStoreForTests();
    }
  });
});
