import { EventEmitter } from "node:events";
import https from "node:https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyFleetLowLatencyMaintenance,
  applyVpsLowLatencyMaintenance,
  clearInfraServerStoreForTests,
  createServerConsoleSession,
  executeServerAction,
  getProxmoxVmLiveFastSample,
  getProxmoxVmRrdMetrics,
  provisionServerFromPaidOrder,
  runServerGuestCommand,
  tuneProxmoxVmAndNetwork,
  clearSavedProxmoxCredentialsForTests,
} from "@/services/infra/server/proxmox.server";
import { analyzeInfraDiagnosticSnapshot } from "@/services/infra/server/infra-autofix.server";

interface RecordedCall {
  method: string;
  url: string;
  body: string;
}

function mockProxmoxHttps(
  handler: (call: RecordedCall) => { status: number; data?: unknown; message?: string },
): RecordedCall[] {
  const calls: RecordedCall[] = [];
  vi.spyOn(https, "request").mockImplementation((...args: unknown[]) => {
    const parsed = args[0] as URL;
    const opts = (args[1] || {}) as https.RequestOptions;
    const cb = (typeof args[1] === "function" ? args[1] : args[2]) as (res: EventEmitter & { statusCode: number }) => void;

    const req = new EventEmitter() as EventEmitter & {
      write: (chunk: string | Buffer) => boolean;
      end: () => void;
      destroy: () => void;
    };
    let body = "";
    req.write = (chunk: string | Buffer) => {
      body += chunk.toString();
      return true;
    };
    req.destroy = () => {};
    req.end = () => {
      const rec: RecordedCall = {
        method: String(opts.method || "GET"),
        url: `${parsed.pathname}${parsed.search}`,
        body,
      };
      calls.push(rec);
      const reply = handler(rec);
      const res = new EventEmitter() as EventEmitter & { statusCode: number };
      res.statusCode = reply.status;
      queueMicrotask(() => {
        cb(res);
        res.emit(
          "data",
          Buffer.from(
            JSON.stringify(
              reply.status >= 200 && reply.status < 300
                ? { data: reply.data }
                : { message: reply.message || "Error" },
            ),
          ),
        );
        res.emit("end");
      });
    };
    return req as unknown as ReturnType<typeof https.request>;
  });
  return calls;
}

describe("Infra Password Reset (Live Guest Agent + Cloud-Init) & RRD Telemetry", () => {
  beforeEach(() => {
    clearInfraServerStoreForTests();
    clearSavedProxmoxCredentialsForTests();
    process.env.PROXMOX_API_URL = "https://10.99.0.2:8006";
    process.env.PROXMOX_NODE = "spa";
    process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
    process.env.PROXMOX_TOKEN_SECRET = "test-secret-token";
    process.env.PROXMOX_TLS_INSECURE = "true";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearInfraServerStoreForTests();
    clearSavedProxmoxCredentialsForTests();
  });

  function makeReadyServer(orderId: string, ownerEmail = "owner@example.com", hostname = "live-node.sparrowx.net") {
    const server = provisionServerFromPaidOrder({
      orderId,
      ownerEmail,
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname,
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 50,
      bandwidthQuotaTb: 1,
      monthlyPriceInr: 799,
    });
    server.provisioningState = "ready";
    server.status = "running";
    server.ipv4 = "203.0.113.25";
    return server;
  }

  it("resets root password live on the running VPS via guest agent + Cloud-Init using real node 'spa'", async () => {
    const server = makeReadyServer("ord-pw-live-1", "owner@example.com", "live-node.sparrowx.net");

    const calls = mockProxmoxHttps((call) => {
      if (call.method === "PUT" && call.url.endsWith(`/config`)) {
        return { status: 200, data: null };
      }
      if (call.method === "PUT" && call.url.endsWith(`/cloudinit`)) {
        return { status: 200, data: null };
      }
      if (call.method === "GET" && call.url.endsWith(`/status/current`)) {
        return { status: 200, data: { status: "running" } };
      }
      if (call.method === "POST" && call.url.endsWith(`/agent/ping`)) {
        return { status: 200, data: { result: {} } };
      }
      if (call.method === "POST" && call.url.endsWith(`/agent/set-user-password`)) {
        return { status: 200, data: { result: {} } };
      }
      if (call.method === "POST" && call.url.endsWith(`/agent/exec`)) {
        return { status: 200, data: { pid: 42 } };
      }
      if (call.method === "GET" && call.url.includes(`/agent/exec-status?pid=42`)) {
        return { status: 200, data: { exited: 1, exitcode: 0, "out-data": "" } };
      }
      return { status: 200, data: {} };
    });

    const res = await executeServerAction(
      { serverId: server.id, action: "reset-password" },
      { email: "owner@example.com", isAdmin: false },
    );

    expect(res.ok).toBe(true);
    expect(res.appliedLive).toBe(true);
    expect(res.rebootRequired).toBe(false);
    expect(res.sshUser).toBe("root");
    expect(res.generatedPassword).toBeTruthy();
    expect(res.credentials?.username).toBe("root");
    expect(res.credentials?.password).toBe(res.generatedPassword);
    expect(res.credentials?.appliedVia).toBe("guest_agent_and_cloud_init");
    expect(res.credentials?.requiresReboot).toBe(false);
    expect(res.credentials?.guestAgentOnline).toBe(true);

    // Must ALWAYS hit real node 'spa', never UI region label 'sg-sin'
    expect(calls.every((c) => c.url.includes("/nodes/spa/qemu/"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/sg-sin/"))).toBe(false);
    expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/config"))).toBe(true);
    expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/cloudinit"))).toBe(true);
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/agent/set-user-password"))).toBe(true);
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/agent/exec"))).toBe(true);
  });

  it("falls back to guest-agent exec chpasswd when agent/set-user-password fails on Linux", async () => {
    const server = makeReadyServer("ord-pw-chpasswd-1", "owner@example.com", "chpasswd.sparrowx.net");
    let execPid = 50;

    const calls = mockProxmoxHttps((call) => {
      if (call.method === "PUT" && call.url.endsWith("/config")) {
        return { status: 200, data: null };
      }
      if (call.method === "PUT" && call.url.endsWith("/cloudinit")) {
        return { status: 200, data: null };
      }
      if (call.method === "GET" && call.url.endsWith("/status/current")) {
        return { status: 200, data: { status: "running" } };
      }
      if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
        return { status: 200, data: { result: {} } };
      }
      if (call.method === "POST" && call.url.endsWith("/agent/set-user-password")) {
        return { status: 500, message: "Command guest-set-user-password has been disabled" };
      }
      if (call.method === "POST" && call.url.endsWith("/agent/exec")) {
        execPid += 1;
        return { status: 200, data: { pid: execPid } };
      }
      if (call.method === "GET" && call.url.includes("/agent/exec-status?pid=")) {
        return { status: 200, data: { exited: 1, exitcode: 0, "out-data": "" } };
      }
      return { status: 200, data: {} };
    });

    const res = await executeServerAction(
      { serverId: server.id, action: "reset-password", customPassword: "FallbackChpasswd!2026" },
      { email: "owner@example.com", isAdmin: false },
    );

    expect(res.ok).toBe(true);
    expect(res.appliedLive).toBe(true);
    expect(res.rebootRequired).toBe(false);
    expect(res.sshUser).toBe("root");
    expect(res.generatedPassword).toBe("FallbackChpasswd!2026");
    const chpasswdCall = calls.find(
      (c) => c.method === "POST" && c.url.endsWith("/agent/exec") && c.body.includes("chpasswd"),
    );
    expect(chpasswdCall).toBeTruthy();
    expect(new URLSearchParams(chpasswdCall?.body || "").get("input-data")).toBe(
      "root:FallbackChpasswd!2026\n",
    );
  });

  it("reports rebootRequired=true honestly when both set-user-password and chpasswd fail", async () => {
    const server = makeReadyServer("ord-pw-bothfail-1", "owner@example.com", "bothfail.sparrowx.net");

    mockProxmoxHttps((call) => {
      if (call.method === "PUT" && call.url.endsWith("/config")) return { status: 200, data: null };
      if (call.method === "PUT" && call.url.endsWith("/cloudinit")) return { status: 200, data: null };
      if (call.method === "GET" && call.url.endsWith("/status/current")) {
        return { status: 200, data: { status: "running" } };
      }
      if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
        return { status: 200, data: { result: {} } };
      }
      if (call.method === "POST" && call.url.endsWith("/agent/set-user-password")) {
        return { status: 500, message: "disabled" };
      }
      if (call.method === "POST" && call.url.endsWith("/agent/exec")) {
        return { status: 500, message: "guest-exec disabled" };
      }
      return { status: 200, data: {} };
    });

    const res = await executeServerAction(
      { serverId: server.id, action: "reset-password" },
      { email: "owner@example.com", isAdmin: false },
    );

    expect(res.ok).toBe(true);
    expect(res.appliedLive).toBe(false);
    expect(res.rebootRequired).toBe(true);
    expect(res.appliedVia).toBe("cloud_init");
    expect(res.guestAgentOnline).toBe(true);
    expect(res.message).toMatch(/live Guest Agent password call failed/i);
  });

  it("handles stopped VM cleanly via Cloud-Init and triggers start when rebootToApply=true", async () => {
    const server = makeReadyServer("ord-pw-stopped-1", "owner@example.com", "stopped.sparrowx.net");
    server.status = "stopped";

    const calls = mockProxmoxHttps((call) => {
      if (call.method === "PUT" && call.url.endsWith("/config")) return { status: 200, data: null };
      if (call.method === "PUT" && call.url.endsWith("/cloudinit")) return { status: 200, data: null };
      if (call.method === "GET" && call.url.endsWith("/status/current")) {
        return { status: 200, data: { status: "stopped" } };
      }
      if (call.method === "POST" && call.url.endsWith("/status/start")) {
        return { status: 200, data: "UPID:spa:00001" };
      }
      return { status: 200, data: {} };
    });

    const res = await executeServerAction(
      { serverId: server.id, action: "reset-password", rebootToApply: true },
      { email: "owner@example.com", isAdmin: false },
    );

    expect(res.ok).toBe(true);
    expect(res.appliedLive).toBe(false);
    expect(res.rebootRequired).toBe(true);
    expect(res.rebootTriggered).toBe(true);
    expect(res.guestAgentOnline).toBe(false);
    expect(calls.some((c) => c.url.endsWith("/agent/ping"))).toBe(false);
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/status/start"))).toBe(true);
  });

  it("reports failure honestly when Proxmox rejects Cloud-Init password update and validates inputs/RBAC", async () => {
    const server = makeReadyServer("ord-pw-fail-1", "owner@example.com", "fail-node.sparrowx.net");
    server.initialRootPassword = "OldPassword!1234";

    mockProxmoxHttps((call) => {
      if (call.method === "PUT" && call.url.endsWith("/config")) {
        return { status: 403, message: "Permission check failed" };
      }
      return { status: 200, data: {} };
    });

    const forbidden = await executeServerAction(
      { serverId: server.id, action: "reset-password" },
      { email: "intruder@example.com", isAdmin: false },
    );
    expect(forbidden.ok).toBe(false);
    expect(forbidden.statusCode).toBe(403);

    const badPass = await executeServerAction(
      { serverId: server.id, action: "reset-password", customPassword: "short" },
      { email: "owner@example.com", isAdmin: false },
    );
    expect(badPass.ok).toBe(false);
    expect(badPass.statusCode).toBe(400);

    const badUser = await executeServerAction(
      { serverId: server.id, action: "reset-password", username: "root;rm -rf /" },
      { email: "owner@example.com", isAdmin: false },
    );
    expect(badUser.ok).toBe(false);
    expect(badUser.statusCode).toBe(400);

    const res = await executeServerAction(
      { serverId: server.id, action: "reset-password", customPassword: "StrongPassword123!" },
      { email: "owner@example.com", isAdmin: false },
    );

    expect(res.ok).toBe(false);
    expect(res.statusCode).toBe(502);
    expect(server.initialRootPassword).toBe("OldPassword!1234");

    // Unprovisioned server must be rejected with 409
    const cloningServer = provisionServerFromPaidOrder({
      orderId: "ord-pw-cloning-1",
      ownerEmail: "owner@example.com",
      planId: "xeon-vps-1",
      planName: "Xeon Gold-1",
      category: "vps",
      hostname: "cloning.sparrowx.net",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 50,
      bandwidthQuotaTb: 1,
      monthlyPriceInr: 799,
    });
    const cloningRes = await executeServerAction(
      { serverId: cloningServer.id, action: "reset-password" },
      { email: "owner@example.com", isAdmin: false },
    );
    expect(cloningRes.ok).toBe(false);
    expect(cloningRes.statusCode).toBe(409);
  });

  it("returns rebootRequired=true honestly when Guest Agent is offline and does not mutate sshKeys on Proxmox failure", async () => {
    const server = makeReadyServer("ord-pw-noagent-1", "owner@example.com", "noagent.sparrowx.net");

    mockProxmoxHttps((call) => {
      if (call.method === "GET" && call.url.endsWith("/status/current")) {
        return { status: 200, data: { status: "running" } };
      }
      if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
        return { status: 500, message: "QEMU guest agent is not running" };
      }
      return { status: 200, data: null };
    });

    const res = await executeServerAction(
      { serverId: server.id, action: "reset-password" },
      { email: "owner@example.com", isAdmin: false },
    );

    expect(res.ok).toBe(true);
    expect(res.appliedLive).toBe(false);
    expect(res.rebootRequired).toBe(true);
    expect(res.sshUser).toBe("root");

    // Verify add-ssh-key does not corrupt server.sshKeys when Proxmox rejects PUT /config
    vi.restoreAllMocks();
    mockProxmoxHttps((call) => {
      if (call.method === "PUT" && call.url.endsWith("/config")) {
        return { status: 500, message: "Proxmox config lock timeout" };
      }
      return { status: 200, data: {} };
    });
    const beforeKeys = server.sshKeys.length;
    const sshRes = await executeServerAction(
      {
        serverId: server.id,
        action: "add-ssh-key",
        sshKeyLabel: "ops-key",
        sshPublicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKeyMaterialForAudit ops@sparrowx.net",
      },
      { email: "owner@example.com", isAdmin: false },
    );
    expect(sshRes.ok).toBe(false);
    expect(sshRes.statusCode).toBe(502);
    expect(server.sshKeys.length).toBe(beforeKeys);
  });

  it("parses Proxmox RRD telemetry accurately and enforces tenant ownership RBAC", async () => {
    const server = provisionServerFromPaidOrder({
      orderId: "ord-rrd-1",
      ownerEmail: "alice@example.com",
      planId: "xeon-vps-2",
      planName: "Xeon Gold-2",
      category: "vps",
      hostname: "metrics.sparrowx.net",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      cpuCores: 4,
      ramTotalGb: 8,
      diskTotalGb: 80,
      bandwidthQuotaTb: 2,
      monthlyPriceInr: 1499,
    });

    mockProxmoxHttps((call) => {
      if (call.url.includes("/rrddata?")) {
        return {
          status: 200,
          data: [
            { time: 1797800000 }, // empty bucket must be skipped
            {
              time: 1797800060,
              cpu: 0.245,
              mem: 2 * 1024 ** 3,
              maxmem: 8 * 1024 ** 3,
              netin: 1_250_000, // 10 Mbps
              netout: 2_500_000, // 20 Mbps
              diskread: 2_097_152, // 2 MB/s
              diskwrite: 5_242_880, // 5 MB/s
            },
          ],
        };
      }
      if (call.url.endsWith("/status/current")) {
        return {
          status: 200,
          data: {
            status: "running",
            cpu: 0.18,
            mem: 2 * 1024 ** 3,
            maxmem: 8 * 1024 ** 3,
            disk: 10 * 1024 ** 3,
            maxdisk: 80 * 1024 ** 3,
            netin: 5 * 1024 ** 3,
            netout: 9 * 1024 ** 3,
            uptime: 3600,
          },
        };
      }
      if (call.url.endsWith("/agent/ping")) {
        return { status: 200, data: { result: {} } };
      }
      return { status: 200, data: {} };
    });

    // Non-owner must be denied 403
    const forbidden = await getProxmoxVmRrdMetrics(server.id, "hour", {
      email: "bob@example.com",
      isAdmin: false,
    });
    expect(forbidden.ok).toBe(false);
    expect(forbidden.statusCode).toBe(403);

    // Owner gets parsed real telemetry
    const okRes = await getProxmoxVmRrdMetrics(server.id, "hour", {
      email: "alice@example.com",
      isAdmin: false,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.points).toHaveLength(1);
    expect(okRes.points[0]?.cpuPct).toBe(24.5);
    expect(okRes.points[0]?.ramUsedGb).toBe(2);
    expect(okRes.points[0]?.ramPct).toBe(25);
    expect(okRes.points[0]?.netInMbps).toBe(10);
    expect(okRes.points[0]?.netOutMbps).toBe(20);
    expect(okRes.points[0]?.diskReadMBps).toBe(2);
    expect(okRes.points[0]?.diskWriteMBps).toBe(5);
    expect(okRes.current?.agentOnline).toBe(true);
    expect(okRes.current?.telemetryLive).toBe(true);
    expect(okRes.current?.netInTotalGb).toBe(5);
    expect(okRes.current?.netOutTotalGb).toBe(9);
  });

  describe("Live Interactive Browser Terminal", () => {
    function makeServer(orderId: string, ownerEmail = "owner@example.com") {
      const server = provisionServerFromPaidOrder({
        orderId,
        ownerEmail,
        planId: "xeon-vps-1",
        planName: "Xeon Gold-1",
        category: "vps",
        hostname: "term-box.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        cpuCores: 2,
        ramTotalGb: 4,
        diskTotalGb: 50,
        bandwidthQuotaTb: 1,
        monthlyPriceInr: 799,
      });
      server.provisioningState = "ready";
      server.status = "running";
      server.ipv4 = "203.0.113.30";
      return server;
    }

    it("performs live Guest Agent handshake using real node 'spa' and returns MOTD details", async () => {
      const server = makeServer("ord-term-live-1");
      const calls = mockProxmoxHttps((call) => {
        if (call.method === "GET" && call.url.endsWith("/status/current")) {
          return { status: 200, data: { status: "running", uptime: 7200 } };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
          return { status: 200, data: { result: {} } };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/exec")) {
          return { status: 200, data: { pid: 91 } };
        }
        if (call.method === "GET" && call.url.includes("/agent/exec-status?pid=91")) {
          return {
            status: 200,
            data: {
              exited: 1,
              exitcode: 0,
              "out-data": [
                "HOST=term-box",
                "USER=root",
                "CWD=/root",
                "KERNEL=Linux 6.8.0-49-generic",
                "UPTIME=up 2 hours",
                "OS=Ubuntu 24.04.1 LTS",
                "LOAD=0.14 0.10 0.08",
              ].join("\n"),
              "err-data": "",
            },
          };
        }
        return { status: 200, data: {} };
      });

      const forbidden = await createServerConsoleSession(server.id, {
        email: "intruder@example.com",
        isAdmin: false,
      });
      expect(forbidden.ok).toBe(false);
      expect(forbidden.statusCode).toBe(403);

      const res = await createServerConsoleSession(server.id, {
        email: "owner@example.com",
        isAdmin: false,
      });
      expect(res.ok).toBe(true);
      expect(res.mode).toBe("live");
      expect(res.agentOnline).toBe(true);
      expect(res.hostname).toBe("term-box");
      expect(res.user).toBe("root");
      expect(res.cwd).toBe("/root");
      expect(res.kernel).toBe("Linux 6.8.0-49-generic");
      expect(res.uptime).toBe("up 2 hours");
      expect(res.osPretty).toBe("Ubuntu 24.04.1 LTS");
      expect(res.loadAvg).toBe("0.14 0.10 0.08");
      expect(calls.every((c) => c.url.includes("/nodes/spa/qemu/"))).toBe(true);
      expect(calls.some((c) => c.url.includes("/sg-sin/"))).toBe(false);
    });

    it("returns offline mode when VM is stopped and ssh-only when Guest Agent is unreachable", async () => {
      const server = makeServer("ord-term-offline-1");

      mockProxmoxHttps((call) => {
        if (call.method === "GET" && call.url.endsWith("/status/current")) {
          return { status: 200, data: { status: "stopped" } };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
          return { status: 500, message: "VM is not running" };
        }
        return { status: 200, data: {} };
      });

      const offlineRes = await createServerConsoleSession(server.id, {
        email: "owner@example.com",
        isAdmin: false,
      });
      expect(offlineRes.ok).toBe(true);
      expect(offlineRes.mode).toBe("offline");
      expect(offlineRes.agentOnline).toBe(false);

      vi.restoreAllMocks();
      mockProxmoxHttps((call) => {
        if (call.method === "GET" && call.url.endsWith("/status/current")) {
          return { status: 200, data: { status: "running" } };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
          return { status: 500, message: "QEMU guest agent is not running" };
        }
        return { status: 200, data: {} };
      });

      const sshOnlyRes = await createServerConsoleSession(server.id, {
        email: "owner@example.com",
        isAdmin: false,
      });
      expect(sshOnlyRes.ok).toBe(true);
      expect(sshOnlyRes.mode).toBe("ssh-only");
      expect(sshOnlyRes.agentOnline).toBe(false);
      expect(sshOnlyRes.sshCommand).toContain("ssh root@");
    });

    it("tracks persistent cwd, strips sentinel, preserves non-zero exit codes, and validates inputs/RBAC", async () => {
      const server = makeServer("ord-term-cmd-1");
      let execSeq = 100;

      const calls = mockProxmoxHttps((call) => {
        if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
          return { status: 200, data: { result: {} } };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/exec")) {
          execSeq += 1;
          return { status: 200, data: { pid: execSeq } };
        }
        if (call.method === "GET" && call.url.includes("/agent/exec-status?pid=101")) {
          return {
            status: 200,
            data: {
              exited: 1,
              exitcode: 0,
              "out-data": "syslog\nauth.log\n__SPX_CWD__:/var/log\n",
              "err-data": "",
            },
          };
        }
        if (call.method === "GET" && call.url.includes("/agent/exec-status?pid=102")) {
          return {
            status: 200,
            data: {
              exited: 1,
              exitcode: 2,
              "out-data": "\n__SPX_CWD__:/var/log\n",
              "err-data": "ls: cannot access '/missing': No such file or directory\n",
            },
          };
        }
        return { status: 200, data: {} };
      });

      const emptyRes = await runServerGuestCommand(server.id, "   ", {
        email: "owner@example.com",
        isAdmin: false,
      });
      expect(emptyRes.ok).toBe(false);
      expect(emptyRes.statusCode).toBe(400);

      const tooLongRes = await runServerGuestCommand(server.id, "a".repeat(1001), {
        email: "owner@example.com",
        isAdmin: false,
      });
      expect(tooLongRes.ok).toBe(false);
      expect(tooLongRes.statusCode).toBe(400);

      const forbiddenRes = await runServerGuestCommand(server.id, "ls", {
        email: "other@example.com",
        isAdmin: false,
      });
      expect(forbiddenRes.ok).toBe(false);
      expect(forbiddenRes.statusCode).toBe(403);

      const cdRes = await runServerGuestCommand(
        server.id,
        "cd /var/log && ls",
        { email: "owner@example.com", isAdmin: false },
        { cwd: "/root" },
      );
      expect(cdRes.ok).toBe(true);
      expect(cdRes.agentOnline).toBe(true);
      expect(cdRes.exitcode).toBe(0);
      expect(cdRes.cwd).toBe("/var/log");
      expect(cdRes.stdout).toBe("syslog\nauth.log");
      expect(cdRes.stdout).not.toContain("__SPX_CWD__:");

      const failCmdRes = await runServerGuestCommand(
        server.id,
        "ls /missing",
        { email: "owner@example.com", isAdmin: false },
        { cwd: cdRes.cwd },
      );
      expect(failCmdRes.ok).toBe(true);
      expect(failCmdRes.exitcode).toBe(2);
      expect(failCmdRes.cwd).toBe("/var/log");
      expect(failCmdRes.stderr).toContain("No such file or directory");
      expect(calls.every((c) => c.url.includes("/nodes/spa/qemu/"))).toBe(true);
    });
  });

  describe("Low-Latency System Maintenance (VPS + Fleet)", () => {
    it("applies TCP BBR/FQ/6h timer on real node 'spa' and enforces RBAC", async () => {
      const server = provisionServerFromPaidOrder({
        orderId: "ord-ll-vps-1",
        ownerEmail: "owner@example.com",
        planId: "xeon-vps-1",
        planName: "Xeon Gold-1",
        category: "vps",
        hostname: "ll-box.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        cpuCores: 2,
        ramTotalGb: 4,
        diskTotalGb: 50,
        bandwidthQuotaTb: 1,
        monthlyPriceInr: 799,
      });

      const calls = mockProxmoxHttps((call) => {
        if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
          return { status: 200, data: { result: {} } };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/exec")) {
          return { status: 200, data: { pid: 210 } };
        }
        if (call.method === "GET" && call.url.includes("/agent/exec-status?pid=210")) {
          return {
            status: 200,
            data: {
              exited: 1,
              exitcode: 0,
              "out-data": "BBR=bbr QDISC=fq IDLE=0 TIMER=active\n",
              "err-data": "",
            },
          };
        }
        return { status: 200, data: {} };
      });

      const forbidden = await applyVpsLowLatencyMaintenance(server.id, {
        email: "other@example.com",
        isAdmin: false,
      });
      expect(forbidden.ok).toBe(false);
      expect(forbidden.statusCode).toBe(403);

      const res = await applyVpsLowLatencyMaintenance(server.id, {
        email: "owner@example.com",
        isAdmin: false,
      });
      expect(res.ok).toBe(true);
      expect(res.congestionControl).toBe("bbr");
      expect(res.qdisc).toBe("fq");
      expect(res.slowStartAfterIdle).toBe(false);
      expect(res.maintenanceTimerActive).toBe(true);
      expect(calls.every((c) => c.url.includes("/nodes/spa/qemu/"))).toBe(true);
    });

    it("enforces admin-only access on fleet tuning and tunes running Linux VPS instances", async () => {
      const srv = provisionServerFromPaidOrder({
        orderId: "ord-ll-fleet-1",
        ownerEmail: "client@example.com",
        planId: "xeon-vps-2",
        planName: "Xeon Gold-2",
        category: "vps",
        hostname: "fleet-node.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        cpuCores: 4,
        ramTotalGb: 8,
        diskTotalGb: 80,
        bandwidthQuotaTb: 2,
        monthlyPriceInr: 1499,
      });
      srv.status = "running";
      srv.provisioningState = "ready";

      const denied = await applyFleetLowLatencyMaintenance({
        email: "client@example.com",
        isAdmin: false,
      });
      expect(denied.ok).toBe(false);
      expect(denied.statusCode).toBe(403);

      mockProxmoxHttps((call) => {
        if (call.method === "GET" && call.url.endsWith("/nodes/spa/qemu")) {
          return {
            status: 200,
            data: [{ vmid: srv.vmid, name: srv.hostname, status: "running", cpu: 0.1, mem: 1024 ** 3, maxmem: 8 * 1024 ** 3 }],
          };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
          return { status: 200, data: { result: {} } };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/exec")) {
          return { status: 200, data: { pid: 311 } };
        }
        if (call.method === "GET" && call.url.includes("/agent/exec-status?pid=311")) {
          return {
            status: 200,
            data: { exited: 1, exitcode: 0, "out-data": "BBR=bbr QDISC=fq IDLE=0 TIMER=active\n" },
          };
        }
        return { status: 200, data: {} };
      });

      const fleet = await applyFleetLowLatencyMaintenance({
        email: "admin@sparrowx.net",
        isAdmin: true,
      });
      expect(fleet.ok).toBe(true);
      expect(fleet.tuned).toBe(1);
      expect(fleet.failed).toBe(0);
    });

    it("detects untuned low-latency profile and passes clean when BBR/FQ/timer are active", () => {
      const server = provisionServerFromPaidOrder({
        orderId: "ord-ll-diag-1",
        ownerEmail: "owner@example.com",
        planId: "xeon-vps-1",
        planName: "Xeon Gold-1",
        category: "vps",
        hostname: "diag-ll.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        cpuCores: 2,
        ramTotalGb: 4,
        diskTotalGb: 50,
        bandwidthQuotaTb: 1,
        monthlyPriceInr: 799,
      });
      server.status = "running";

      const untuned = analyzeInfraDiagnosticSnapshot({
        server,
        configured: true,
        liveStatus: {
          status: "running",
          cpuPct: 12,
          ramUsedGb: 1,
          ramTotalGb: 4,
          ramPct: 25,
          diskUsedGb: 10,
          diskTotalGb: 50,
          diskPct: 20,
          uptimeSeconds: 3600,
          agentConfigured: true,
        },
        vmConfig: null,
        guestAgentOnline: true,
        sshReachable: true,
        rdpChecked: false,
        rdpReachable: null,
        guestDiskPct: 20,
        guestDnsHealthy: true,
        guestSshActive: true,
        guestRdpActive: null,
        guestLowLatency: {
          congestionControl: "cubic",
          qdisc: "pfifo_fast",
          slowStartAfterIdle: true,
          maintenanceTimerActive: false,
        },
      });
      expect(untuned.issues.some((i) => i.code === "SPX_INFRA_LOW_LATENCY_NOT_TUNED")).toBe(true);
      expect(untuned.probes.lowLatency?.optimized).toBe(false);

      const tuned = analyzeInfraDiagnosticSnapshot({
        server,
        configured: true,
        liveStatus: {
          status: "running",
          cpuPct: 12,
          ramUsedGb: 1,
          ramTotalGb: 4,
          ramPct: 25,
          diskUsedGb: 10,
          diskTotalGb: 50,
          diskPct: 20,
          uptimeSeconds: 3600,
          agentConfigured: true,
        },
        vmConfig: null,
        guestAgentOnline: true,
        sshReachable: true,
        rdpChecked: false,
        rdpReachable: null,
        guestDiskPct: 20,
        guestDnsHealthy: true,
        guestSshActive: true,
        guestRdpActive: null,
        guestLowLatency: {
          congestionControl: "bbr",
          qdisc: "fq",
          slowStartAfterIdle: false,
          maintenanceTimerActive: true,
        },
      });
      expect(tuned.issues).toHaveLength(0);
      expect(tuned.probes.lowLatency?.optimized).toBe(true);
    });

    it("getProxmoxVmLiveFastSample computes delta Mbps / MB/s and tuneProxmoxVmAndNetwork applies MTU 1380 + 00-sparrowx-ssh.conf", async () => {
      const server = makeReadyServer("ord-tune-fast-1", "owner@example.com", "fast-in.sparrowx.net");
      server.category = "vds";
      let tick = 0;

      const calls = mockProxmoxHttps((call) => {
        if (call.method === "GET" && call.url.endsWith("/status/current")) {
          tick += 1;
          return {
            status: 200,
            data: {
              status: "running",
              cpu: 0.22,
              mem: 2 * 1024 ** 3,
              maxmem: 4 * 1024 ** 3,
              disk: 10 * 1024 ** 3,
              maxdisk: 50 * 1024 ** 3,
              netin: tick * 1_000_000,
              netout: tick * 500_000,
              diskread: tick * 2 * 1_048_576,
              diskwrite: tick * 1_048_576,
              uptime: 1200 + tick,
            },
          };
        }
        if (call.method === "GET" && call.url.endsWith("/config")) {
          return {
            status: 200,
            data: {
              net0: "virtio=BC:24:11:AA:BB:CC,bridge=vmbr2,firewall=1",
              agent: "0",
              balloon: 2048,
            },
          };
        }
        if (call.method === "GET" && call.url.includes("/storage/local/content")) {
          return {
            status: 200,
            data: [{ volid: "local:snippets/sparrowx-ssh.yaml", content: "snippets" }],
          };
        }
        if (call.method === "PUT" && (call.url.endsWith("/config") || call.url.endsWith("/cloudinit"))) {
          return { status: 200, data: null };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/ping")) {
          return { status: 200, data: { result: {} } };
        }
        if (call.method === "POST" && call.url.endsWith("/agent/exec")) {
          return { status: 200, data: { pid: 88 } };
        }
        if (call.method === "GET" && call.url.includes("/agent/exec-status?pid=88")) {
          return {
            status: 200,
            data: {
              exited: 1,
              exitcode: 0,
              "out-data": "SPX_SSH_OK\nBBR=bbr QDISC=fq IDLE=0 TIMER=active\n",
            },
          };
        }
        return { status: 200, data: {} };
      });

      const s1 = await getProxmoxVmLiveFastSample(server.id, { email: "owner@example.com", isAdmin: false });
      expect(s1.ok).toBe(true);
      expect(s1.cpuPct).toBe(22);
      expect(s1.agentOnline).toBe(true);

      await new Promise((r) => setTimeout(r, 450));
      const s2 = await getProxmoxVmLiveFastSample(server.id, { email: "owner@example.com", isAdmin: false });
      expect(s2.ok).toBe(true);
      expect(s2.netInMbps).toBeGreaterThan(0);
      expect(s2.diskReadMBps).toBeGreaterThan(0);

      const tune = await tuneProxmoxVmAndNetwork(server.id, { email: "admin@sparrowx.net", isAdmin: true });
      expect(tune.ok).toBe(true);
      expect(tune.guestAgentOnline).toBe(true);
      expect(tune.sshHealed).toBe(true);
      expect(tune.lowLatencyApplied).toBe(true);
      expect(tune.appliedConfigChanges).toContain("agent=enabled=1,fstrim_cloned_disks=1");
      expect(tune.appliedConfigChanges).toContain("balloon=0");

      const putCall = calls.find((c) => c.method === "PUT" && c.url.endsWith("/config"));
      expect(putCall).toBeTruthy();
      const decodedPut = decodeURIComponent(putCall!.body);
      expect(decodedPut).toContain("mtu=1380");
      expect(decodedPut).toContain("firewall=0");
      expect(decodedPut).toContain("sparrowx-ssh.yaml");

      const execCall = calls.find((c) => c.method === "POST" && c.url.endsWith("/agent/exec"));
      expect(execCall).toBeTruthy();
      expect(decodeURIComponent(execCall!.body)).toContain("00-sparrowx-ssh.conf");
    });
  });
});
