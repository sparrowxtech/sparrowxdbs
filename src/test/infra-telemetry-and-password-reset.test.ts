import { EventEmitter } from "node:events";
import https from "node:https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearInfraServerStoreForTests,
  executeServerAction,
  getProxmoxVmRrdMetrics,
  provisionServerFromPaidOrder,
  saveVerifiedProxmoxCredentials,
  clearSavedProxmoxCredentialsForTests,
} from "@/lib/server/proxmox.server";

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

  it("resets root password live on the running VPS via guest agent + Cloud-Init using real node 'spa'", async () => {
    const server = provisionServerFromPaidOrder({
      orderId: "ord-pw-live-1",
      ownerEmail: "owner@example.com",
      planId: "xeon-vps-1",
      planName: "Xeon VPS-1",
      category: "vps",
      hostname: "live-node.sparrowx.net",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 50,
      bandwidthQuotaTb: 1,
      monthlyPriceInr: 799,
    });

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
    expect(res.generatedPassword).toBeTruthy();

    // Must ALWAYS hit real node 'spa', never UI region label 'sg-sin'
    expect(calls.every((c) => c.url.includes("/nodes/spa/qemu/"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/sg-sin/"))).toBe(false);
    expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/cloudinit"))).toBe(true);
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/agent/set-user-password"))).toBe(true);
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/agent/exec"))).toBe(true);
  });

  it("reports failure honestly when Proxmox rejects Cloud-Init password update", async () => {
    const server = provisionServerFromPaidOrder({
      orderId: "ord-pw-fail-1",
      ownerEmail: "owner@example.com",
      planId: "xeon-vps-1",
      planName: "Xeon VPS-1",
      category: "vps",
      hostname: "fail-node.sparrowx.net",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 50,
      bandwidthQuotaTb: 1,
      monthlyPriceInr: 799,
    });

    mockProxmoxHttps((call) => {
      if (call.method === "PUT" && call.url.endsWith("/config")) {
        return { status: 403, message: "Permission check failed" };
      }
      return { status: 200, data: {} };
    });

    const res = await executeServerAction(
      { serverId: server.id, action: "reset-password", customPassword: "StrongPassword123!" },
      { email: "owner@example.com", isAdmin: false },
    );

    expect(res.ok).toBe(false);
    expect(res.statusCode).toBe(502);
  });

  it("returns rebootRequired=true honestly when Guest Agent is offline", async () => {
    const server = provisionServerFromPaidOrder({
      orderId: "ord-pw-noagent-1",
      ownerEmail: "owner@example.com",
      planId: "xeon-vps-1",
      planName: "Xeon VPS-1",
      category: "vps",
      hostname: "noagent.sparrowx.net",
      region: "sg-sin",
      os: "Ubuntu 24.04 LTS",
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 50,
      bandwidthQuotaTb: 1,
      monthlyPriceInr: 799,
    });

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
  });

  it("parses Proxmox RRD telemetry accurately and enforces tenant ownership RBAC", async () => {
    const server = provisionServerFromPaidOrder({
      orderId: "ord-rrd-1",
      ownerEmail: "alice@example.com",
      planId: "xeon-vps-2",
      planName: "Xeon VPS-2",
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
});
