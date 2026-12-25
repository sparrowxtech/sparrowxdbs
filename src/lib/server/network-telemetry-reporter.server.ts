import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { env } from "./config.server";
import {
  isValidDiscordWebhookUrl,
  resolveDiscordWebhookUrl,
} from "./discord-webhook.server";
import {
  getOvhIpPoolSummary,
  normalizeInfraRegion,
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
  const canonical = normalizeInfraRegion(rawRegion ?? undefined);
  if (canonical === "sg-sin") return "singapore";
  if (canonical === "in-mum") return "india";
  return "other";
}

export function resolveSparrowxLogoUrl(): string {
  const explicit = env("SPARROWX_DISCORD_AVATAR_URL")?.trim();
  if (explicit && explicit.startsWith("https://")) {
    return explicit;
  }
  const domain = env("SPARROWX_DOMAIN")?.trim().toLowerCase();
  if (
    domain &&
    domain !== "localhost" &&
    domain !== "127.0.0.1" &&
    domain !== "::1"
  ) {
    const cleanDomain = domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (cleanDomain) {
      return `https://${cleanDomain}/sparrowx-logo.png`;
    }
  }
  return "https://sparrowx.net/sparrowx-logo.png";
}

export function resolvePulseIntervalMs(): number {
  const rawInterval = Number(env("SPARROWX_NETWORK_PULSE_INTERVAL_MS"));
  return Number.isFinite(rawInterval) && rawInterval >= 60_000
    ? Math.round(rawInterval)
    : DEFAULT_PULSE_INTERVAL_MS;
}

interface NetworkPulseState {
  messageId?: string;
  webhookHash?: string;
  lastDispatchedAt?: number;
}

function getPulseStatePath(): string {
  const dir = env("SPARROWX_DATA_DIR") || path.join(process.cwd(), "data");
  return path.join(dir, "network-pulse-state.json");
}

function readPulseState(): NetworkPulseState {
  const fp = getPulseStatePath();
  try {
    if (!fs.existsSync(fp)) return {};
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const record = parsed as Record<string, unknown>;
    return {
      ...(typeof record.messageId === "string" && record.messageId.trim()
        ? { messageId: record.messageId.trim() }
        : {}),
      ...(typeof record.webhookHash === "string" && record.webhookHash.trim()
        ? { webhookHash: record.webhookHash.trim() }
        : {}),
      ...(typeof record.lastDispatchedAt === "number" && Number.isFinite(record.lastDispatchedAt)
        ? { lastDispatchedAt: record.lastDispatchedAt }
        : {}),
    };
  } catch {
    return {};
  }
}

function writePulseState(state: NetworkPulseState): void {
  const fp = getPulseStatePath();
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const tmp = `${fp}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, fp);
  } catch {
    // Non-fatal in read-only test/sandbox environments
  }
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

  const hasOffline =
    sg?.status === "offline" || ind?.status === "offline" || pve?.status === "offline";
  const hasDegraded =
    pve?.status === "unconfigured" ||
    (report.indiaStats.total > 0 &&
      report.indiaStats.reachable < Math.ceil(report.indiaStats.total * 0.8));

  const color = hasOffline
    ? 0xef4444
    : hasDegraded
      ? 0xf59e0b
      : 0x10b981;

  const gatewayLines = report.gateways.map((g) => {
    if (g.status === "active") {
      return `🟢 **${g.label}** (\`${g.region}\`) — ACTIVE · \`${g.latencyMs ?? "?"}ms\``;
    }
    if (g.status === "offline") {
      return `🔴 **${g.label}** (\`${g.region}\`) — OFFLINE (\`${g.target ?? "unreachable"}\`)`;
    }
    if (g.id === "ovh-in") {
      return `⚪ **${g.label}** (\`${g.region}\`) — STANDBY`;
    }
    return `🟡 **${g.label}** (\`${g.region}\`) — NOT CONFIGURED`;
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
  const intervalMins = Math.max(1, Math.round(resolvePulseIntervalMs() / 60_000));
  const logoUrl = resolveSparrowxLogoUrl();

  const totalPoolValue =
    `Free: **${report.ipPool.free}** · Assigned: **${report.ipPool.assigned}**\nTotal: **${report.ipPool.total}** · NAT Ready: **${report.ipPool.natReady}**` +
    (report.ipPool.reserved > 0 ? `\nReserved: **${report.ipPool.reserved}**` : "");

  const sgPoolValue =
    `Free: **${report.ipPool.singapore.free}** · Assigned: **${report.ipPool.singapore.assigned}**\nTotal: **${report.ipPool.singapore.total}** · NAT Ready: **${report.ipPool.singapore.natReady}**`;

  const indiaPoolValue =
    report.ipPool.india.total === 0
      ? "Free: **0** · Assigned: **0**\nTotal: **0** · _Standby_"
      : `Free: **${report.ipPool.india.free}** · Assigned: **${report.ipPool.india.assigned}**\nTotal: **${report.ipPool.india.total}** · NAT Ready: **${report.ipPool.india.natReady}**`;

  return {
    username: "SparrowX Network & Latency Pulse",
    avatar_url: logoUrl,
    allowed_mentions: { parse: [] as string[] },
    embeds: [
      {
        author: {
          name: "SparrowX Infrastructure Telemetry",
          icon_url: logoUrl,
        },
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
            value: totalPoolValue,
            inline: true,
          },
          {
            name: "OVH Singapore (sg-sin)",
            value: sgPoolValue,
            inline: true,
          },
          {
            name: "OVH India (in-mum)",
            value: indiaPoolValue,
            inline: true,
          },
          ...zoneFields,
        ],
        footer: {
          text: `Live status · Auto-updated every ${intervalMins}m · India Avg: ${avgText} (Best: ${bestText}) · Reachable: ${report.indiaStats.reachable}/${report.indiaStats.total} · Host: ${report.host}`,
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

function appendWaitQuery(webhookUrl: string): string {
  return `${webhookUrl}${webhookUrl.includes("?") ? "&" : "?"}wait=true`;
}

export async function dispatchNetworkPulseToDiscord(opts?: {
  probeFn?: TcpProbeFn;
  fetchFn?: typeof fetch;
  force?: boolean;
  minIntervalMs?: number;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  messageId?: string;
  mode?: "created" | "updated" | "skipped";
  skipped?: boolean;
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
    return { ok: true, status: 204, mode: "skipped", skipped: true, report };
  }

  const webhookHash = crypto
    .createHash("sha256")
    .update(webhookUrl)
    .digest("hex")
    .slice(0, 16);
  const state = readPulseState();

  if (!opts?.force) {
    const cooldownMs = opts?.minIntervalMs ?? 0;
    if (
      cooldownMs > 0 &&
      state.lastDispatchedAt &&
      Date.now() - state.lastDispatchedAt < cooldownMs
    ) {
      return {
        ok: true,
        skipped: true,
        mode: "skipped",
        ...(state.messageId ? { messageId: state.messageId } : {}),
        report,
      };
    }
  }

  const doFetch = opts?.fetchFn ?? globalThis.fetch;
  const payload = formatNetworkPulseDiscordPayload(report);
  const existingMessageId =
    env("SPARROWX_DISCORD_STATUS_MESSAGE_ID")?.trim() ||
    (state.webhookHash === webhookHash ? state.messageId : undefined);

  try {
    if (existingMessageId) {
      const editUrl = `${webhookUrl.split("?")[0]}/messages/${encodeURIComponent(existingMessageId)}`;
      const editRes = await doFetch(editUrl, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          embeds: payload.embeds,
          allowed_mentions: payload.allowed_mentions,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (editRes.ok) {
        writePulseState({
          messageId: existingMessageId,
          webhookHash,
          lastDispatchedAt: Date.now(),
        });
        return {
          ok: true,
          status: editRes.status,
          messageId: existingMessageId,
          mode: "updated",
          report,
        };
      }
      if (editRes.status !== 404 && editRes.status !== 400) {
        return {
          ok: false,
          status: editRes.status,
          error: `Discord webhook edit returned HTTP ${editRes.status}`,
          report,
        };
      }
      // Fall through to POST when the stored message was deleted or invalid
    }

    const res = await doFetch(appendWaitQuery(webhookUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    let createdId: string | undefined;
    if (res.ok) {
      try {
        const text = await res.text();
        if (text) {
          const parsed = JSON.parse(text) as { id?: unknown };
          if (typeof parsed.id === "string" && parsed.id.trim()) {
            createdId = parsed.id.trim();
          }
        }
      } catch {
        // Ignore empty or non-JSON responses (e.g. 204 No Content)
      }
      writePulseState({
        ...(createdId ? { messageId: createdId } : {}),
        webhookHash,
        lastDispatchedAt: Date.now(),
      });
    }
    return {
      ok: res.ok,
      status: res.status,
      ...(createdId ? { messageId: createdId } : {}),
      ...(res.ok
        ? { mode: "created" as const }
        : { error: `Discord webhook returned HTTP ${res.status}` }),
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

  const intervalMs = resolvePulseIntervalMs();
  const minIntervalMs = Math.floor(intervalMs * 0.85);

  const runTick = () => {
    void dispatchNetworkPulseToDiscord({ minIntervalMs }).catch(() => {
      // Never crash server loop on transient telemetry errors
    });
  };

  const initialTimer = setTimeout(runTick, INITIAL_PULSE_DELAY_MS);
  if (typeof initialTimer.unref === "function") initialTimer.unref();

  const intervalTimer = setInterval(runTick, intervalMs);
  if (typeof intervalTimer.unref === "function") intervalTimer.unref();
}
