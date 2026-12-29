import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addOvhTunnelIp, allocateOvhTunnelIp } from "@/services/infra/server/ovh-ip-pool.server";
import {
  collectNetworkPulseReport,
  dispatchNetworkPulseToDiscord,
  formatNetworkPulseDiscordPayload,
  INDIA_STATE_PROBES,
} from "@/services/infra/server/network-telemetry-reporter.server";

describe("Network Telemetry Reporter (10-min India Network & All-India Latency Pulse)", () => {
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
    delete process.env.SPARROWX_DISCORD_STATUS_MESSAGE_ID;
    delete process.env.SPARROWX_DISCORD_AVATAR_URL;
    delete process.env.SPARROWX_DOMAIN;
    delete process.env.SPARROWX_NETWORK_PULSE_INTERVAL_MS;
    delete process.env.SPARROWX_DISCORD_SECURITY_WEBHOOK_URL;
    delete process.env.SPARROWX_DISCORD_WEBHOOK_URL;
  });

  afterEach(() => {
    fs.rmSync(testDataDir, { recursive: true, force: true });
    process.env = { ...prevEnv };
  });

  it("aggregates India IP pool counts, gateway status, and all 22 Indian states", async () => {
    // Seed 2 India IPs (1 free, 1 assigned) and 1 legacy non-India IP (classified as other)
    await addOvhTunnelIp({
      publicIpv4: "148.113.10.20",
      tunnelPrivateIp: "10.10.20.10",
      gateway: "10.10.20.1",
      bridge: "vmbr2",
      region: "in-mum",
    });
    await addOvhTunnelIp({
      publicIpv4: "148.113.10.21",
      tunnelPrivateIp: "10.10.20.11",
      gateway: "10.10.20.1",
      bridge: "vmbr2",
      region: "in-mum",
    });
    await addOvhTunnelIp({
      publicIpv4: "51.79.190.10",
      tunnelPrivateIp: "10.10.10.10",
      region: "sg-sin",
    });

    // Mark one India IP as assigned via the real IP pool allocator
    const allocated = await allocateOvhTunnelIp({
      serverId: "srv_test_in_1",
      vmid: 101,
      ownerEmail: "owner@sparrowx.net",
      region: "in-mum",
    });
    expect(allocated?.region).toBe("in-mum");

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

    expect(report.gateways.map((g) => g.id)).toEqual(["ovh-in", "proxmox"]);
    expect(report.gateways.find((g) => g.id === "ovh-in")?.status).toBe("active");
    expect(report.gateways.find((g) => g.id === "proxmox")?.status).toBe("active");

    expect(report.ipPool.total).toBe(3);
    expect(report.ipPool.free).toBe(2);
    expect(report.ipPool.assigned).toBe(1);
    expect(report.ipPool.india.total).toBe(2);
    expect(report.ipPool.india.free).toBe(1);
    expect(report.ipPool.india.assigned).toBe(1);
    expect(report.ipPool.other.total).toBe(1);
    expect(report.ipPool.other.free).toBe(1);
    expect(report.ipPool.other.assigned).toBe(0);

    expect(report.indiaStates).toHaveLength(INDIA_STATE_PROBES.length);
    expect(report.indiaStates).toHaveLength(22);
    expect(report.indiaStats.reachable).toBe(21);
    expect(report.indiaStats.total).toBe(22);
    expect(report.indiaStats.avgMs).toBeGreaterThan(0);
  });

  it("reports Mumbai, India gateway as STANDBY without leaking env hints, brands with SparrowX logo, and respects Discord field limits", async () => {
    const report = await collectNetworkPulseReport({
      probeFn: async () => ({ ok: true, latencyMs: 32 }),
    });

    const indiaGw = report.gateways.find((g) => g.id === "ovh-in");
    expect(indiaGw?.status).toBe("unconfigured");

    const payload = formatNetworkPulseDiscordPayload(report);
    expect(payload.avatar_url).toBe("https://sparrowx.net/sparrowx-logo.png");
    const embed = payload.embeds[0]!;
    expect(embed.author.icon_url).toBe("https://sparrowx.net/sparrowx-logo.png");
    expect(embed.title).toContain("All-India Latency Pulse");
    // Proxmox is unconfigured in this test, so embed is amber
    expect(embed.color).toBe(0xf59e0b);

    let totalEmbedLen = embed.title.length + embed.footer.text.length;
    for (const f of embed.fields) {
      expect(f.value.length, `Field "${f.name}" exceeded 1024 chars`).toBeLessThanOrEqual(1024);
      totalEmbedLen += f.name.length + f.value.length;
    }
    expect(totalEmbedLen).toBeLessThanOrEqual(6000);

    const joined = embed.fields.map((f) => `${f.name}\n${f.value}`).join("\n");
    expect(joined).toContain("India & Proxmox Nodes");
    expect(joined).toContain("Mumbai, India Gateway");
    expect(joined).toContain("Mumbai, India (in-mum)");
    expect(joined).toContain("STANDBY");
    expect(joined).not.toContain("OVH Singapore");
    expect(joined).not.toContain("OVH_INDIA_GATEWAY_IP");
    expect(joined).toContain("Free:");
    expect(joined).toContain("Assigned:");
    expect(joined).toContain("South India Latency");
    expect(joined).toContain("West India Latency");
    expect(joined).toContain("North India Latency");
    expect(joined).toContain("East & Central India Latency");

    // When Proxmox is active, standby India gateway alone keeps the embed green
    process.env.PROXMOX_API_URL = "https://10.99.0.2:8006";
    const healthyReport = await collectNetworkPulseReport({
      probeFn: async () => ({ ok: true, latencyMs: 32 }),
    });
    expect(formatNetworkPulseDiscordPayload(healthyReport).embeds[0]!.color).toBe(0x10b981);

    // When a gateway is offline, embed turns red
    const offlineReport = await collectNetworkPulseReport({
      probeFn: async (host) => ({ ok: host !== "10.99.0.2", latencyMs: host === "10.99.0.2" ? null : 32 }),
    });
    expect(formatNetworkPulseDiscordPayload(offlineReport).embeds[0]!.color).toBe(0xef4444);
  });

  it("classifies India region aliases (in-bom, mumbai) into india bucket and legacy aliases into other", async () => {
    await addOvhTunnelIp({
      publicIpv4: "148.113.10.50",
      tunnelPrivateIp: "10.10.20.50",
      region: "in-bom",
    });
    await addOvhTunnelIp({
      publicIpv4: "148.113.10.51",
      tunnelPrivateIp: "10.10.20.51",
      region: "mumbai",
    });
    await addOvhTunnelIp({
      publicIpv4: "51.79.190.50",
      tunnelPrivateIp: "10.10.10.50",
      region: "sg-sin",
    });

    const report = await collectNetworkPulseReport({
      probeFn: async () => ({ ok: true, latencyMs: 25 }),
    });

    expect(report.ipPool.india.total).toBe(2);
    expect(report.ipPool.other.total).toBe(1);
  });

  it("creates, edits in place, enforces cooldown, and recreates after 404", async () => {
    const webhook = "https://discord.com/api/webhooks/123456789012345678/test_token_abc123";
    process.env.SPARROWX_DISCORD_STATUS_WEBHOOK_URL = webhook;
    process.env.OVH_SG_GATEWAY_IP = "51.79.190.179";
    process.env.OVH_INDIA_GATEWAY_IP = "148.113.10.1";
    process.env.PROXMOX_API_URL = "https://10.99.0.2:8006";

    const calls: Array<{ method: string; url: string; body: string }> = [];
    const fetchMock = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method || "GET";
      const body = String(init?.body ?? "");
      calls.push({ method, url, body });

      if (method === "POST") {
        const id = calls.filter((c) => c.method === "POST").length === 1 ? "msg_1001" : "msg_1002";
        return new Response(JSON.stringify({ id }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "PATCH") {
        const shouldFail404 = calls.filter((c) => c.method === "PATCH").length === 2;
        return shouldFail404
          ? new Response(null, { status: 404 })
          : new Response(JSON.stringify({ id: "msg_1001" }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    // 1. Initial dispatch creates a message with ?wait=true and persists its ID
    const first = await dispatchNetworkPulseToDiscord({
      probeFn: async () => ({ ok: true, latencyMs: 29 }),
      fetchFn: fetchMock,
    });
    expect(first.ok).toBe(true);
    expect(first.mode).toBe("created");
    expect(first.messageId).toBe("msg_1001");
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.url).toBe(`${webhook}?wait=true`);
    expect(calls[0]!.body).toContain("Live India Network, IP Pool & All-India Latency Pulse");
    expect(calls[0]!.body).toContain("https://sparrowx.net/sparrowx-logo.png");
    expect(calls[0]!.body).toContain("Mumbai, India Gateway");
    expect(calls[0]!.body).toContain("Proxmox Core");
    expect(calls[0]!.body).not.toContain("OVH Singapore");
    expect(calls[0]!.body).toContain("29ms");

    // 2. Rapid tick with cooldown enabled is skipped without calling Discord
    const skipped = await dispatchNetworkPulseToDiscord({
      probeFn: async () => ({ ok: true, latencyMs: 30 }),
      fetchFn: fetchMock,
      minIntervalMs: 60_000,
    });
    expect(skipped.ok).toBe(true);
    expect(skipped.skipped).toBe(true);
    expect(skipped.mode).toBe("skipped");
    expect(calls).toHaveLength(1);

    // 3. Forced refresh edits the existing message in place via PATCH
    const updated = await dispatchNetworkPulseToDiscord({
      probeFn: async () => ({ ok: true, latencyMs: 24 }),
      fetchFn: fetchMock,
      force: true,
    });
    expect(updated.ok).toBe(true);
    expect(updated.mode).toBe("updated");
    expect(updated.messageId).toBe("msg_1001");
    expect(calls[1]!.method).toBe("PATCH");
    expect(calls[1]!.url).toBe(`${webhook}/messages/msg_1001`);

    // 4. If PATCH returns 404 (message deleted), fall back to POST and store new ID
    const recreated = await dispatchNetworkPulseToDiscord({
      probeFn: async () => ({ ok: true, latencyMs: 22 }),
      fetchFn: fetchMock,
      force: true,
    });
    expect(recreated.ok).toBe(true);
    expect(recreated.mode).toBe("created");
    expect(recreated.messageId).toBe("msg_1002");
    expect(calls[2]!.method).toBe("PATCH");
    expect(calls[3]!.method).toBe("POST");
    expect(calls[3]!.url).toBe(`${webhook}?wait=true`);
  });
});
