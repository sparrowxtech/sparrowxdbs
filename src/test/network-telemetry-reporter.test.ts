import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addOvhTunnelIp, allocateOvhTunnelIp } from "@/lib/server/ovh-ip-pool.server";
import {
  collectNetworkPulseReport,
  dispatchNetworkPulseToDiscord,
  formatNetworkPulseDiscordPayload,
  INDIA_STATE_PROBES,
} from "@/lib/server/network-telemetry-reporter.server";

describe("Network Telemetry Reporter (10-min OVH & All-India Latency Pulse)", () => {
  const prevEnv = { ...process.env };
  const testDataDir = path.join(process.cwd(), "data-test-net-pulse");

  beforeEach(() => {
    fs.rmSync(testDataDir, { recursive: true, force: true });
    fs.mkdirSync(testDataDir, { recursive: true });
    process.env.SPARROWX_DATA_DIR = testDataDir;
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_HOST;
    delete process.env.OVH_SG_GATEWAY_IP;
    delete process.env.OVH_INDIA_GATEWAY_IP;
    delete process.env.OVH_IN_GATEWAY_IP;
    delete process.env.OVH_INDIA_PROBE_PORT;
    delete process.env.PROXMOX_API_URL;
    delete process.env.SPARROWX_DISCORD_STATUS_WEBHOOK_URL;
    delete process.env.SPARROWX_DISCORD_SECURITY_WEBHOOK_URL;
    delete process.env.SPARROWX_DISCORD_WEBHOOK_URL;
  });

  afterEach(() => {
    fs.rmSync(testDataDir, { recursive: true, force: true });
    process.env = { ...prevEnv };
  });

  it("aggregates Singapore & India IP pool counts, gateway status, and all 22 Indian states", async () => {
    // Seed 2 Singapore IPs (1 free, 1 assigned) and 1 India IP (free)
    await addOvhTunnelIp({
      publicIpv4: "51.79.190.10",
      tunnelPrivateIp: "10.10.10.10",
      region: "sg-sin",
    });
    await addOvhTunnelIp({
      publicIpv4: "51.79.190.11",
      tunnelPrivateIp: "10.10.10.11",
      region: "sg-sin",
    });
    await addOvhTunnelIp({
      publicIpv4: "148.113.10.20",
      tunnelPrivateIp: "10.10.20.10",
      gateway: "10.10.20.1",
      bridge: "vmbr2",
      region: "in-mum",
    });

    // Mark one Singapore IP as assigned via the real IP pool allocator
    const allocated = await allocateOvhTunnelIp({
      serverId: "srv_test_sg_1",
      vmid: 101,
      ownerEmail: "owner@sparrowx.net",
      region: "sg-sin",
    });
    expect(allocated?.region).toBe("sg-sin");

    process.env.OVH_SG_GATEWAY_IP = "51.79.190.179";
    process.env.OVH_INDIA_GATEWAY_IP = "148.113.10.1";
    process.env.PROXMOX_API_URL = "https://10.99.0.2:8006";

    let callIdx = 0;
    const report = await collectNetworkPulseReport({
      probeFn: async (host) => {
        callIdx += 1;
        if (host === "www.iitjammu.ac.in") {
          return { ok: false, latencyMs: null };
        }
        return { ok: true, latencyMs: 18 + (callIdx % 40) };
      },
    });

    expect(report.gateways.find((g) => g.id === "ovh-sg")?.status).toBe("active");
    expect(report.gateways.find((g) => g.id === "ovh-in")?.status).toBe("active");
    expect(report.gateways.find((g) => g.id === "proxmox")?.status).toBe("active");

    expect(report.ipPool.total).toBe(3);
    expect(report.ipPool.free).toBe(2);
    expect(report.ipPool.assigned).toBe(1);
    expect(report.ipPool.singapore.total).toBe(2);
    expect(report.ipPool.singapore.free).toBe(1);
    expect(report.ipPool.singapore.assigned).toBe(1);
    expect(report.ipPool.india.total).toBe(1);
    expect(report.ipPool.india.free).toBe(1);
    expect(report.ipPool.india.assigned).toBe(0);

    expect(report.indiaStates).toHaveLength(INDIA_STATE_PROBES.length);
    expect(report.indiaStates).toHaveLength(22);
    expect(report.indiaStats.reachable).toBe(21);
    expect(report.indiaStats.total).toBe(22);
    expect(report.indiaStats.avgMs).toBeGreaterThan(0);
  });

  it("reports OVH India as unconfigured when no IP or Indian pool row exists and respects Discord field limits", async () => {
    const report = await collectNetworkPulseReport({
      probeFn: async () => ({ ok: true, latencyMs: 32 }),
    });

    const indiaGw = report.gateways.find((g) => g.id === "ovh-in");
    expect(indiaGw?.status).toBe("unconfigured");

    const payload = formatNetworkPulseDiscordPayload(report);
    const embed = payload.embeds[0]!;
    expect(embed.title).toContain("All-India Latency Pulse");
    expect(embed.color).toBe(0xf59e0b);

    let totalEmbedLen = embed.title.length + embed.footer.text.length;
    for (const f of embed.fields) {
      expect(f.value.length, `Field "${f.name}" exceeded 1024 chars`).toBeLessThanOrEqual(1024);
      totalEmbedLen += f.name.length + f.value.length;
    }
    expect(totalEmbedLen).toBeLessThanOrEqual(6000);

    const joined = embed.fields.map((f) => `${f.name}\n${f.value}`).join("\n");
    expect(joined).toContain("OVH Singapore");
    expect(joined).toContain("OVH India");
    expect(joined).toContain("Free:");
    expect(joined).toContain("Assigned:");
    expect(joined).toContain("South India Latency");
    expect(joined).toContain("West India Latency");
    expect(joined).toContain("North India Latency");
    expect(joined).toContain("East & Central India Latency");
  });

  it("dispatches formatted pulse payload to the configured Discord webhook URL", async () => {
    const webhook = "https://discord.com/api/webhooks/123456789012345678/test_token_abc123";
    process.env.SPARROWX_DISCORD_STATUS_WEBHOOK_URL = webhook;
    process.env.OVH_SG_GATEWAY_IP = "51.79.190.179";
    process.env.OVH_INDIA_GATEWAY_IP = "148.113.10.1";
    process.env.PROXMOX_API_URL = "https://10.99.0.2:8006";

    let capturedUrl = "";
    let capturedBody = "";
    const res = await dispatchNetworkPulseToDiscord({
      probeFn: async () => ({ ok: true, latencyMs: 29 }),
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = typeof input === "string" ? input : input.toString();
        capturedBody = String(init?.body ?? "");
        return new Response(null, { status: 204 });
      }) as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe(204);
    expect(capturedUrl).toBe(webhook);
    expect(capturedBody).toContain("Live OVH Network, IP Pool & All-India Latency Pulse");
    expect(capturedBody).toContain("OVH Singapore");
    expect(capturedBody).toContain("OVH India");
    expect(capturedBody).toContain("29ms");
  });
});
