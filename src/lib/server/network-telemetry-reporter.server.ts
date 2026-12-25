import net from "node:net";
import os from "node:os";
import { env } from "./config.server";
import {
  isValidDiscordWebhookUrl,
  resolveDiscordWebhookUrl,
} from "./discord-webhook.server";
import {
  getOvhIpPoolSummary,
  type OvhTunnelIpEntry,
} from "./ovh-ip-pool.server";

export interface GatewayProbeResult {
  id: "ovh-sg" | "ovh-in" | "proxmox";
  label: string;
  region: string;
  target: string | null;
  status: "active" | "offline" | "unconfigured";
  latencyMs: number | null;
}

export interface IndiaStateProbe {
  state: string;
  city: string;
  zone: "South" | "West" | "North" | "East & Central";
  host: string;
  port: number;
}

export interface IndiaStateLatencyResult extends IndiaStateProbe {
  ok: boolean;
  latencyMs: number | null;
}

export interface RegionIpBreakdown {
  region: string;
  free: number;
  assigned: number;
  reserved: number;
  total: number;
  natReady: number;
}

export interface NetworkPulseReport {
  generatedAt: string;
  host: string;
  gateways: GatewayProbeResult[];
  ipPool: {
    total: number;
    free: number;
    assigned: number;
    reserved: number;
    natReady: number;
    singapore: RegionIpBreakdown;
    india: RegionIpBreakdown;
    other: RegionIpBreakdown;
  };
  indiaStates: IndiaStateLatencyResult[];
  indiaStats: {
    reachable: number;
    total: number;
    avgMs: number | null;
    minMs: number | null;
    maxMs: number | null;
  };
}

export const INDIA_STATE_PROBES: readonly IndiaStateProbe[] = [
  // South
  { state: "Tamil Nadu", city: "Chennai", zone: "South", host: "southindia.api.cognitive.microsoft.com", port: 443 },
  { state: "Karnataka", city: "Bengaluru", zone: "South", host: "blr1.digitaloceanspaces.com", port: 443 },
  { state: "Telangana", city: "Hyderabad", zone: "South", host: "ec2.ap-south-2.amazonaws.com", port: 443 },
  { state: "Kerala", city: "Kochi", zone: "South", host: "cusat.ac.in", port: 443 },
  { state: "Andhra Pradesh", city: "Tirupati", zone: "South", host: "www.iittp.ac.in", port: 443 },
  // West
  { state: "Maharashtra", city: "Mumbai", zone: "West", host: "ec2.ap-south-1.amazonaws.com", port: 443 },
  { state: "Maharashtra", city: "Pune", zone: "West", host: "centralindia.api.cognitive.microsoft.com", port: 443 },
  { state: "Gujarat", city: "Ahmedabad", zone: "West", host: "www.iima.ac.in", port: 443 },
  { state: "Goa", city: "Panaji", zone: "West", host: "www.iitgoa.ac.in", port: 443 },
  { state: "Rajasthan", city: "Jaipur", zone: "West", host: "www.mnit.ac.in", port: 443 },
  // North
  { state: "Delhi NCR", city: "New Delhi", zone: "North", host: "asia-south2-run.googleapis.com", port: 443 },
  { state: "Uttar Pradesh", city: "Kanpur", zone: "North", host: "www.iitk.ac.in", port: 443 },
  { state: "Punjab", city: "Chandigarh", zone: "North", host: "puchd.ac.in", port: 443 },
  { state: "Uttarakhand", city: "Roorkee", zone: "North", host: "www.iitr.ac.in", port: 443 },
  { state: "Jammu & Kashmir", city: "Jammu", zone: "North", host: "www.iitjammu.ac.in", port: 443 },
  // East & Central
  { state: "West Bengal", city: "Kolkata", zone: "East & Central", host: "www.iitkgp.ac.in", port: 443 },
  { state: "Odisha", city: "Bhubaneswar", zone: "East & Central", host: "www.iitbbs.ac.in", port: 443 },
  { state: "Bihar", city: "Patna", zone: "East & Central", host: "www.iitp.ac.in", port: 443 },
  { state: "Assam", city: "Guwahati", zone: "East & Central", host: "www.iitg.ac.in", port: 443 },
  { state: "Madhya Pradesh", city: "Indore", zone: "East & Central", host: "www.iiti.ac.in", port: 443 },
  { state: "Chhattisgarh", city: "Bhilai", zone: "East & Central", host: "www.iitbhilai.ac.in", port: 443 },
  { state: "Jharkhand", city: "Dhanbad", zone: "East & Central", host: "www.iitism.ac.in", port: 443 },
];

export type TcpProbeFn = (
  host: string,
  port: number,
  timeoutMs?: number,
) => Promise<{ ok: boolean; latencyMs: number | null }>;

export function probeTcpLatency(
  host: string,
  port: number,
  timeoutMs = 2500,
): Promise<{ ok: boolean; latencyMs: number | null }> {
  return new Promise((resolve) => {
    let settled = false;
    const start = Date.now();
    const socket = net.createConnection({ host, port });

    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      const elapsed = Math.max(1, Math.round(Date.now() - start));
      socket.destroy();
      resolve({ ok, latencyMs: ok ? elapsed : null });
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function summarizeBucket(region: string, items: OvhTunnelIpEntry[]): RegionIpBreakdown {
  let free = 0;
  let assigned = 0;
  let reserved = 0;
  let natReady = 0;
  for (const item of items) {
    if (item.status === "free") {
      free += 1;
      if (item.natBound) natReady += 1;
    } else if (item.status === "assigned") {
      assigned += 1;
    } else if (item.status === "reserved") {
      reserved += 1;
    }
  }
  return {
    region,
    free,
    assigned,
    reserved,
    total: items.length,
    natReady,
  };
}

function classifyRegion(rawRegion: string | undefined | null): "singapore" | "india" | "other" {
  const r = String(rawRegion || "").trim().toLowerCase();
  if (r.startsWith("sg")) return "singapore";
  if (r.startsWith("in-") || r === "india") return "india";
  return "other";
}

function parseProxmoxTarget(): { host: string; port: number } | null {
  const raw = env("PROXMOX_API_URL");
  if (!raw) return null;
  try {
    const u = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (!u.hostname) return null;
    const port = Number(u.port) || (u.protocol === "http:" ? 80 : 8006);
    return { host: u.hostname, port };
  } catch {
    return null;
  }
}

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

export async function collectNetworkPulseReport(opts?: {
  probeFn?: TcpProbeFn;
}): Promise<NetworkPulseReport> {
  const probe = opts?.probeFn ?? probeTcpLatency;
  const generatedAt = new Date().toISOString();
  const hostName = (() => {
    try {
      return os.hostname().slice(0, 48);
    } catch {
      return "sparrowx-core";
    }
  })();

  let poolEntries: OvhTunnelIpEntry[] = [];
  let poolTotals = { total: 0, free: 0, assigned: 0, reserved: 0, natReady: 0 };
  try {
    const summary = await getOvhIpPoolSummary();
    poolEntries = summary.entries;
    poolTotals = {
      total: summary.total,
      free: summary.free,
      assigned: summary.assigned,
      reserved: summary.reserved,
      natReady: summary.natReady,
    };
  } catch {
    // Keep empty counts if pool lookup fails temporarily
  }

  const sgEntries: OvhTunnelIpEntry[] = [];
  const inEntries: OvhTunnelIpEntry[] = [];
  const otherEntries: OvhTunnelIpEntry[] = [];
  for (const entry of poolEntries) {
    const bucket = classifyRegion(entry.region);
    if (bucket === "singapore") sgEntries.push(entry);
    else if (bucket === "india") inEntries.push(entry);
    else otherEntries.push(entry);
  }

  // Resolve gateway probe targets
  const sgCandidates = [
    env("OVH_SG_GATEWAY_IP"),
    env("OVH_SG_GATEWAY_HOST"),
    env("SPARROWX_PUBLIC_IP"),
  ].filter((v): v is string => Boolean(v && !isLoopbackHost(v)));
  const sgHost = sgCandidates[0] || "ec2.ap-southeast-1.amazonaws.com";
  const sgPort = Number(env("OVH_SG_PROBE_PORT")) || 443;

  const explicitInHost =
    env("OVH_INDIA_GATEWAY_IP") ||
    env("OVH_IN_GATEWAY_IP") ||
    env("OVH_INDIA_GATEWAY_HOST");
  const inHost = explicitInHost || inEntries[0]?.publicIpv4 || null;
  const explicitInPort = env("OVH_INDIA_PROBE_PORT");
  const inPort = Number(explicitInPort) || 22;

  const pveTarget = parseProxmoxTarget();

  const sgProbePromise = probe(sgHost, sgPort, 2500).then(
    (res): GatewayProbeResult => ({
      id: "ovh-sg",
      label: "OVH Singapore",
      region: "sg-sin",
      target: `${sgHost}:${sgPort}`,
      status: res.ok ? "active" : "offline",
      latencyMs: res.latencyMs,
    }),
  );

  const inProbePromise: Promise<GatewayProbeResult> = inHost
    ? (async () => {
        const primary = await probe(inHost, inPort, 2500);
        if (primary.ok || explicitInPort) {
          return {
            id: "ovh-in" as const,
            label: "OVH India",
            region: "in-mum",
            target: `${inHost}:${inPort}`,
            status: primary.ok ? ("active" as const) : ("offline" as const),
            latencyMs: primary.latencyMs,
          };
        }
        const fallback = await probe(inHost, 443, 2500);
        return {
          id: "ovh-in" as const,
          label: "OVH India",
          region: "in-mum",
          target: fallback.ok ? `${inHost}:443` : `${inHost}:${inPort}`,
          status: fallback.ok ? ("active" as const) : ("offline" as const),
          latencyMs: fallback.latencyMs,
        };
      })()
    : Promise.resolve({
        id: "ovh-in" as const,
        label: "OVH India",
        region: "in-mum",
        target: null,
        status: "unconfigured" as const,
        latencyMs: null,
      });

  const pveProbePromise: Promise<GatewayProbeResult> = pveTarget
    ? probe(pveTarget.host, pveTarget.port, 2500).then(
        (res): GatewayProbeResult => ({
          id: "proxmox",
          label: "Proxmox Core",
          region: env("PROXMOX_NODE") || "spa",
          target: `${pveTarget.host}:${pveTarget.port}`,
          status: res.ok ? "active" : "offline",
          latencyMs: res.latencyMs,
        }),
      )
    : Promise.resolve({
        id: "proxmox" as const,
        label: "Proxmox Core",
        region: env("PROXMOX_NODE") || "spa",
        target: null,
        status: "unconfigured" as const,
        latencyMs: null,
      });

  const indiaProbesPromise = Promise.all(
    INDIA_STATE_PROBES.map(async (item): Promise<IndiaStateLatencyResult> => {
      const res = await probe(item.host, item.port, 2500);
      return { ...item, ok: res.ok, latencyMs: res.latencyMs };
    }),
  );

  const [sgRes, inRes, pveRes, indiaStates] = await Promise.all([
    sgProbePromise,
    inProbePromise,
    pveProbePromise,
    indiaProbesPromise,
  ]);

  const reachableValues = indiaStates
    .map((s) => s.latencyMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const indiaStats = {
    reachable: reachableValues.length,
    total: indiaStates.length,
    avgMs:
      reachableValues.length > 0
        ? Math.round(reachableValues.reduce((a, b) => a + b, 0) / reachableValues.length)
        : null,
    minMs: reachableValues.length > 0 ? Math.min(...reachableValues) : null,
    maxMs: reachableValues.length > 0 ? Math.max(...reachableValues) : null,
  };

  return {
    generatedAt,
    host: hostName,
    gateways: [sgRes, inRes, pveRes],
    ipPool: {
      ...poolTotals,
      singapore: summarizeBucket("sg-sin", sgEntries),
      india: summarizeBucket("in-mum", inEntries),
      other: summarizeBucket("other", otherEntries),
    },
    indiaStates,
    indiaStats,
  };
}

function latencyDot(ms: number | null, ok: boolean): string {
  if (!ok || ms === null) return "🔴";
  if (ms <= 60) return "🟢";
  if (ms <= 120) return "🟡";
  return "🟠";
}

function formatZoneLines(items: IndiaStateLatencyResult[]): string {
  const lines = items.map((item) => {
    const label = `${item.state} (${item.city})`.slice(0, 26).padEnd(26, " ");
    const metric =
      item.ok && item.latencyMs !== null
        ? `${String(item.latencyMs).padStart(3, " ")}ms`
        : "TIMEOUT";
    return `${latencyDot(item.latencyMs, item.ok)} ${label} ${metric}`;
  });
  const body = `\`\`\`\n${lines.join("\n")}\n\`\`\``;
  return body.length <= 1020 ? body : `${body.slice(0, 1012)}\n\`\`\``;
}

export function formatNetworkPulseDiscordPayload(report: NetworkPulseReport) {
  const sg = report.gateways.find((g) => g.id === "ovh-sg");
  const ind = report.gateways.find((g) => g.id === "ovh-in");
  const pve = report.gateways.find((g) => g.id === "proxmox");

  const hasOffline = sg?.status === "offline" || ind?.status === "offline";
  const hasUnconfiguredOrTimeout =
    ind?.status === "unconfigured" ||
    pve?.status !== "active" ||
    report.indiaStats.reachable < report.indiaStats.total;

  const color = hasOffline
    ? 0xef4444
    : hasUnconfiguredOrTimeout
      ? 0xf59e0b
      : 0x10b981;

  const gatewayLines = report.gateways.map((g) => {
    if (g.status === "active") {
      return `🟢 **${g.label}** (\`${g.region}\`) — ACTIVE · \`${g.latencyMs ?? "?"}ms\``;
    }
    if (g.status === "offline") {
      return `🔴 **${g.label}** (\`${g.region}\`) — OFFLINE (\`${g.target ?? "unreachable"}\`)`;
    }
    const hint =
      g.id === "ovh-in"
        ? "set `OVH_INDIA_GATEWAY_IP`"
        : "set `PROXMOX_API_URL`";
    return `🟡 **${g.label}** (\`${g.region}\`) — NOT CONFIGURED (${hint})`;
  });

  const zones: Array<{
    zone: IndiaStateProbe["zone"];
    title: string;
  }> = [
    { zone: "South", title: "South India Latency" },
    { zone: "West", title: "West India Latency" },
    { zone: "North", title: "North India Latency" },
    { zone: "East & Central", title: "East & Central India Latency" },
  ];

  const zoneFields = zones.map(({ zone, title }) => ({
    name: title,
    value: formatZoneLines(report.indiaStates.filter((s) => s.zone === zone)),
    inline: false,
  }));

  const avgText = report.indiaStats.avgMs !== null ? `${report.indiaStats.avgMs}ms` : "n/a";
  const bestText = report.indiaStats.minMs !== null ? `${report.indiaStats.minMs}ms` : "n/a";

  return {
    username: "SparrowX Network & Latency Pulse",
    allowed_mentions: { parse: [] as string[] },
    embeds: [
      {
        title: "Live OVH Network, IP Pool & All-India Latency Pulse",
        color,
        fields: [
          {
            name: "OVH & Proxmox Nodes",
            value: gatewayLines.join("\n").slice(0, 1020),
            inline: false,
          },
          {
            name: "IP Pool · Total",
            value: `Free: **${report.ipPool.free}** | Assigned: **${report.ipPool.assigned}** | Total: **${report.ipPool.total}**\nNAT Ready: **${report.ipPool.natReady}**`,
            inline: true,
          },
          {
            name: "OVH Singapore (sg-sin)",
            value: `Free: **${report.ipPool.singapore.free}** | Assigned: **${report.ipPool.singapore.assigned}** | Total: **${report.ipPool.singapore.total}**`,
            inline: true,
          },
          {
            name: "OVH India (in-mum)",
            value: `Free: **${report.ipPool.india.free}** | Assigned: **${report.ipPool.india.assigned}** | Total: **${report.ipPool.india.total}**`,
            inline: true,
          },
          ...zoneFields,
        ],
        footer: {
          text: `Auto-updated every 10m · India Avg: ${avgText} (Best: ${bestText}) · Reachable: ${report.indiaStats.reachable}/${report.indiaStats.total} · Host: ${report.host}`,
        },
        timestamp: report.generatedAt,
      },
    ],
  };
}

export function resolveStatusWebhookUrl(): string | null {
  const dedicated = env("SPARROWX_DISCORD_STATUS_WEBHOOK_URL");
  if (isValidDiscordWebhookUrl(dedicated)) return dedicated.trim();
  return resolveDiscordWebhookUrl("security");
}

export async function dispatchNetworkPulseToDiscord(opts?: {
  probeFn?: TcpProbeFn;
  fetchFn?: typeof fetch;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  report: NetworkPulseReport;
}> {
  const report = await collectNetworkPulseReport(
    opts?.probeFn ? { probeFn: opts.probeFn } : undefined,
  );
  const webhookUrl = resolveStatusWebhookUrl();
  if (!webhookUrl) {
    return {
      ok: false,
      error:
        "Discord status webhook URL not configured (set SPARROWX_DISCORD_STATUS_WEBHOOK_URL or SPARROWX_DISCORD_SECURITY_WEBHOOK_URL).",
      report,
    };
  }

  if (!opts?.fetchFn && (process.env.NODE_ENV === "test" || process.env.VITEST)) {
    return { ok: true, status: 204, report };
  }

  const doFetch = opts?.fetchFn ?? globalThis.fetch;
  const payload = formatNetworkPulseDiscordPayload(report);

  try {
    const res = await doFetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    return {
      ok: res.ok,
      status: res.status,
      ...(res.ok ? {} : { error: `Discord webhook returned HTTP ${res.status}` }),
      report,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Discord webhook dispatch failed",
      report,
    };
  }
}

const DEFAULT_PULSE_INTERVAL_MS = 10 * 60_000;
const INITIAL_PULSE_DELAY_MS = 45_000;

declare global {
  // eslint-disable-next-line no-var
  var __sparrowxNetworkPulseStarted: boolean | undefined;
}

export function startNetworkPulseScheduler(): void {
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return;
  if (env("SPARROWX_NETWORK_PULSE_ENABLED") === "false") return;
  if (globalThis.__sparrowxNetworkPulseStarted) return;
  globalThis.__sparrowxNetworkPulseStarted = true;

  const rawInterval = Number(env("SPARROWX_NETWORK_PULSE_INTERVAL_MS"));
  const intervalMs =
    Number.isFinite(rawInterval) && rawInterval >= 60_000
      ? Math.round(rawInterval)
      : DEFAULT_PULSE_INTERVAL_MS;

  const runTick = () => {
    void dispatchNetworkPulseToDiscord().catch(() => {
      // Never crash server loop on transient telemetry errors
    });
  };

  const initialTimer = setTimeout(runTick, INITIAL_PULSE_DELAY_MS);
  if (typeof initialTimer.unref === "function") initialTimer.unref();

  const intervalTimer = setInterval(runTick, intervalMs);
  if (typeof intervalTimer.unref === "function") intervalTimer.unref();
}
