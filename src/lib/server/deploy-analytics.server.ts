import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface ProjectTrafficAnalytics {
  source: "nginx-json" | "none";
  windowHours: number;
  uniqueVisitors: number;
  pageViews: number;
  totalRequests: number;
  bandwidthMb: number;
  avgLatencyMs: number;
  wafBlockedCount: number;
  errorRatePct: number;
  statusBreakdown: {
    s2xx: number;
    s3xx: number;
    s4xx: number;
    s5xx: number;
  };
  topPaths: Array<{
    path: string;
    requests: number;
    avgLatencyMs: number;
  }>;
  hourlySeries: Array<{
    t: string;
    visitors: number;
    requests: number;
    blocked: number;
  }>;
  waf: {
    active: boolean;
    autoSsl: boolean;
    rateLimitRps: number;
    shieldHeaders: boolean;
  };
}

const STATIC_ASSET_EXT_RE =
  /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|otf|eot|mp4|webm|json|xml|txt)$/i;

const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_LINES = 5000;

export function emptyProjectTrafficAnalytics(): ProjectTrafficAnalytics {
  return {
    source: "none",
    windowHours: 24,
    uniqueVisitors: 0,
    pageViews: 0,
    totalRequests: 0,
    bandwidthMb: 0,
    avgLatencyMs: 0,
    wafBlockedCount: 0,
    errorRatePct: 0,
    statusBreakdown: { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 },
    topPaths: [],
    hourlySeries: [],
    waf: {
      active: true,
      autoSsl: true,
      rateLimitRps: 45,
      shieldHeaders: true,
    },
  };
}

function readTailLines(filePath: string): string[] {
  const stat = fs.statSync(filePath);
  if (stat.size <= 0) return [];
  const start = Math.max(0, stat.size - MAX_READ_BYTES);
  const length = stat.size - start;
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, start);
    const lines = buf.toString("utf8").split(/\r?\n/).filter(Boolean);
    if (start > 0 && lines.length > 0) {
      lines.shift(); // drop possibly truncated first line
    }
    return lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines;
  } finally {
    fs.closeSync(fd);
  }
}

interface ParsedAccessEntry {
  ts?: string;
  ip?: string;
  method?: string;
  uri?: string;
  status?: number;
  bytes?: number;
  rt?: number;
}

export function getProjectTrafficAnalytics(
  slug: string,
  options?: { logDir?: string; nowMs?: number },
): ProjectTrafficAnalytics {
  const safeSlug = slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (!safeSlug) return emptyProjectTrafficAnalytics();

  const logDir =
    options?.logDir?.trim() ||
    process.env.SPARROWX_NGINX_APPS_LOG_DIR?.trim() ||
    "/var/log/nginx/apps";
  const logFile = path.join(logDir, `app-${safeSlug}.log`);

  if (!fs.existsSync(logFile)) {
    return emptyProjectTrafficAnalytics();
  }

  let lines: string[] = [];
  try {
    lines = readTailLines(logFile);
  } catch {
    return emptyProjectTrafficAnalytics();
  }

  if (lines.length === 0) {
    return { ...emptyProjectTrafficAnalytics(), source: "nginx-json" };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const windowCutoffMs = nowMs - 24 * 60 * 60 * 1000;
  const uniqueIps = new Set<string>();
  let pageViews = 0;
  let totalRequests = 0;
  let totalBytes = 0;
  let totalLatencySec = 0;
  let latencySamples = 0;
  let wafBlockedCount = 0;
  const statusBreakdown = { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 };
  const pathStats = new Map<string, { requests: number; latencySumMs: number }>();

  // Last 12 hourly buckets ending at current hour
  const currentHourMs = Math.floor(nowMs / 3_600_000) * 3_600_000;
  const bucketMap = new Map<
    number,
    { label: string; ips: Set<string>; requests: number; blocked: number }
  >();
  for (let i = 11; i >= 0; i--) {
    const hMs = currentHourMs - i * 3_600_000;
    const d = new Date(hMs);
    const label = `${String(d.getUTCHours()).padStart(2, "0")}:00`;
    bucketMap.set(hMs, { label, ips: new Set(), requests: 0, blocked: 0 });
  }

  for (const raw of lines) {
    let entry: ParsedAccessEntry;
    try {
      entry = JSON.parse(raw) as ParsedAccessEntry;
    } catch {
      continue;
    }

    const tsMs = entry.ts ? Date.parse(entry.ts) : NaN;
    if (Number.isFinite(tsMs) && tsMs < windowCutoffMs) {
      continue;
    }

    totalRequests += 1;
    const status = Number(entry.status || 0);
    const bytes = Math.max(0, Number(entry.bytes || 0));
    const rtSec = Math.max(0, Number(entry.rt || 0));
    const method = String(entry.method || "GET").toUpperCase();
    const rawUri = String(entry.uri || "/").split("?")[0] || "/";
    const cleanPath = rawUri.startsWith("/") ? rawUri.slice(0, 120) : `/${rawUri.slice(0, 119)}`;

    totalBytes += bytes;
    if (Number.isFinite(rtSec)) {
      totalLatencySec += rtSec;
      latencySamples += 1;
    }

    let ipHash = "";
    if (entry.ip) {
      ipHash = crypto
        .createHash("sha256")
        .update(`${safeSlug}:${entry.ip}`)
        .digest("hex")
        .slice(0, 16);
      uniqueIps.add(ipHash);
    }

    if (status >= 200 && status < 300) statusBreakdown.s2xx += 1;
    else if (status >= 300 && status < 400) statusBreakdown.s3xx += 1;
    else if (status >= 400 && status < 500) statusBreakdown.s4xx += 1;
    else if (status >= 500) statusBreakdown.s5xx += 1;

    const isBlocked = status === 403 || status === 429;
    if (isBlocked) wafBlockedCount += 1;

    if (
      method === "GET" &&
      status > 0 &&
      status < 400 &&
      !STATIC_ASSET_EXT_RE.test(cleanPath) &&
      !cleanPath.startsWith("/.well-known/")
    ) {
      pageViews += 1;
    }

    const pStat = pathStats.get(cleanPath) ?? { requests: 0, latencySumMs: 0 };
    pStat.requests += 1;
    pStat.latencySumMs += rtSec * 1000;
    pathStats.set(cleanPath, pStat);

    if (Number.isFinite(tsMs)) {
      const bucketMs = Math.floor(tsMs / 3_600_000) * 3_600_000;
      const bucket = bucketMap.get(bucketMs);
      if (bucket) {
        bucket.requests += 1;
        if (isBlocked) bucket.blocked += 1;
        if (ipHash) bucket.ips.add(ipHash);
      }
    }
  }

  const topPaths = Array.from(pathStats.entries())
    .sort((a, b) => b[1].requests - a[1].requests)
    .slice(0, 6)
    .map(([p, st]) => ({
      path: p,
      requests: st.requests,
      avgLatencyMs: st.requests > 0 ? Math.round(st.latencySumMs / st.requests) : 0,
    }));

  const hourlySeries = Array.from(bucketMap.values()).map((b) => ({
    t: b.label,
    visitors: b.ips.size,
    requests: b.requests,
    blocked: b.blocked,
  }));

  return {
    source: "nginx-json",
    windowHours: 24,
    uniqueVisitors: uniqueIps.size,
    pageViews,
    totalRequests,
    bandwidthMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    avgLatencyMs: latencySamples > 0 ? Math.round((totalLatencySec / latencySamples) * 1000) : 0,
    wafBlockedCount,
    errorRatePct:
      totalRequests > 0 ? Number(((statusBreakdown.s5xx / totalRequests) * 100).toFixed(2)) : 0,
    statusBreakdown,
    topPaths,
    hourlySeries,
    waf: {
      active: true,
      autoSsl: true,
      rateLimitRps: 45,
      shieldHeaders: true,
    },
  };
}
